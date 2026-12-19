import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import sharp, { type OutputInfo } from 'sharp';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { inScope, type Actor } from '../access/access.js';
import { AiService } from '../ai/ai.service.js';
import { BuildingGateService } from '../ai/building-gate.service.js';
import { PhotoStorageService } from '../ai/photo-storage.service.js';
import { combine, overridden, type Suggestion } from '../ai/damage-classes.js';

export const MAX_PHOTOS = 6;
export const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
/** Stored photos are re-encoded: upright, at most this many pixels on the long side, no EXIF (no GPS in the file). */
const STORED_MAX_SIDE = 2048;
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp', 'heif']);

type PhotoRow = {
  id: string;
  clientId: string | null;
  filePath: string;
  heatmapPath: string | null;
  width: number | null;
  height: number | null;
  sortOrder: number;
  aiLabel: string | null;
  aiConfidence: number | null;
  aiProbabilities: unknown;
  aiModelVersion: string | null;
  createdAt: Date;
};
export type UploadedFile = { buffer: Buffer; mimetype: string; size: number; originalname?: string };

/**
 * Photos of an assessment, stored on the server's disk and classified by the damage model on upload (when it is
 * loaded). The assessment then carries the combined suggestion: the photos' class probabilities averaged.
 * Only the author adds or removes photos, and only while the assessment is a draft or rejected.
 */
@Injectable()
export class AssessmentPhotosService {
  private readonly logger = new Logger(AssessmentPhotosService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    private readonly storage: PhotoStorageService,
    private readonly gate: BuildingGateService,
  ) {}

  /** A photo as the API returns it; links are relative to the API base and signed. */
  present(photo: PhotoRow) {
    return {
      id: photo.id,
      clientId: photo.clientId,
      width: photo.width,
      height: photo.height,
      sortOrder: photo.sortOrder,
      createdAt: photo.createdAt,
      url: this.storage.link(photo.id, 'image'),
      heatmapUrl: photo.heatmapPath ? this.storage.link(photo.id, 'heatmap') : null,
      ai: photo.aiLabel
        ? {
            label: photo.aiLabel,
            confidence: photo.aiConfidence,
            probabilities: photo.aiProbabilities as Record<string, number> | null,
            modelVersion: photo.aiModelVersion,
          }
        : null,
    };
  }

  async list(assessmentId: string) {
    const photos = await this.prisma.assessmentPhoto.findMany({ where: { assessmentId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
    return photos.map((photo) => this.present(photo));
  }

  private async editable(assessmentId: string, actor: Actor) {
    const assessment = await this.prisma.assessment.findUnique({ where: { id: assessmentId } });
    if (!assessment || assessment.authorId !== actor.id || !inScope(actor, assessment.district)) throw new NotFoundException('Assessment not found.');
    if (assessment.status !== 'DRAFT' && assessment.status !== 'REJECTED')
      throw new ConflictException({ message: 'Photos can only be changed on drafts and rejected assessments.', code: 'ASSESSMENT_LOCKED' });
    return assessment;
  }

  /**
   * Checks, stores and classifies one photo. A retry with the same clientId returns the photo already stored. A photo
   * the building gate refuses is answered 422 NOT_A_BUILDING with its score: it is not stored and not classified, and
   * only the refusal is logged (who, when, score), never the image.
   */
  async upload(
    assessmentId: string,
    file: UploadedFile | undefined,
    clientId: string | undefined,
    actor: Actor,
  ): Promise<{ photo: ReturnType<AssessmentPhotosService['present']>; suggestion: Suggestion | null }> {
    if (clientId) {
      const existing = await this.prisma.assessmentPhoto.findUnique({ where: { clientId }, include: { assessment: { select: { authorId: true } } } });
      if (existing) {
        if (existing.assessmentId !== assessmentId || existing.assessment.authorId !== actor.id)
          throw new ConflictException({ message: 'This photo id is already used.', code: 'PHOTO_ID_TAKEN' });
        return { photo: this.present(existing), suggestion: await this.suggestion(assessmentId) };
      }
    }
    if (!file?.buffer?.length) throw new BadRequestException({ message: 'Attach one image in the "photo" field.', code: 'PHOTO_MISSING' });
    const assessment = await this.editable(assessmentId, actor);
    const count = await this.prisma.assessmentPhoto.count({ where: { assessmentId } });
    if (count >= MAX_PHOTOS) throw new ConflictException({ message: `An assessment has at most ${MAX_PHOTOS} photos.`, code: 'PHOTO_LIMIT' });

    let stored: { data: Buffer; info: OutputInfo };
    try {
      const meta = await sharp(file.buffer).metadata();
      if (!meta.format || !ACCEPTED_FORMATS.has(meta.format)) throw new Error('format');
      stored = await sharp(file.buffer)
        .rotate()
        .resize({ width: STORED_MAX_SIDE, height: STORED_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 85, mozjpeg: true })
        .toBuffer({ resolveWithObject: true });
    } catch {
      throw new BadRequestException({ message: 'The photo must be a JPEG, PNG, WebP or HEIC image.', code: 'PHOTO_INVALID' });
    }
    const verdict = await this.gate.check(stored.data);
    if (!verdict.accepted) {
      await this.gate.recordRejection(verdict, actor, assessmentId);
      throw new UnprocessableEntityException({
        message: "This photo doesn't look like a building. Take a photo of the building's facade or the damage.",
        code: 'NOT_A_BUILDING',
        reason: verdict.reason,
        score: verdict.score,
        threshold: verdict.threshold,
        topPrompt: verdict.topPrompt,
      });
    }
    const id = randomUUID();
    const filePath = await this.storage.save(`assessments/${assessmentId}/${id}.jpg`, stored.data);
    const result = await this.ai.classify(stored.data);
    const heatmapPath = result?.heatmap ? await this.storage.save(`assessments/${assessmentId}/${id}.heatmap.png`, result.heatmap) : null;
    try {
      const photo = await this.prisma.assessmentPhoto.create({
        data: {
          id,
          assessmentId,
          clientId: clientId ?? null,
          filePath,
          heatmapPath,
          width: stored.info.width,
          height: stored.info.height,
          sortOrder: count,
          ...(result
            ? { aiLabel: result.label, aiConfidence: result.confidence, aiProbabilities: result.probabilities, aiModelVersion: result.modelVersion }
            : {}),
        },
      });
      const suggestion = await this.recompute(assessment.id);
      return { photo: this.present(photo), suggestion };
    } catch (error) {
      await this.storage.remove(filePath);
      await this.storage.remove(heatmapPath);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && clientId)
        return this.upload(assessmentId, undefined, clientId, actor);
      throw error;
    }
  }

  async remove(assessmentId: string, photoId: string, actor: Actor) {
    await this.editable(assessmentId, actor);
    const photo = await this.prisma.assessmentPhoto.findFirst({ where: { id: photoId, assessmentId } });
    if (!photo) throw new NotFoundException('Photo not found.');
    await this.prisma.assessmentPhoto.delete({ where: { id: photoId } });
    await this.storage.remove(photo.filePath);
    await this.storage.remove(photo.heatmapPath);
    return { id: photoId, deleted: true, suggestion: await this.recompute(assessmentId) };
  }

  /** The combined suggestion over the assessment's photos, as stored. */
  async suggestion(assessmentId: string) {
    const photos = await this.prisma.assessmentPhoto.findMany({ where: { assessmentId }, select: { aiProbabilities: true, aiModelVersion: true } });
    return combine(
      photos.map((photo) => ({ probabilities: photo.aiProbabilities as Record<string, number> | null, modelVersion: photo.aiModelVersion })),
      this.ai.threshold,
    );
  }

  /**
   * Classifies photos stored while the model was unavailable (when it is loaded now), then writes the combined
   * suggestion and the override flag on the assessment. Called on every photo change and on submit.
   */
  async recompute(assessmentId: string, tx: Prisma.TransactionClient = this.prisma) {
    if (this.ai.available) {
      const pending = await tx.assessmentPhoto.findMany({ where: { assessmentId, aiLabel: null } });
      for (const photo of pending) {
        try {
          const result = await this.ai.classify(await readFile(this.storage.absolute(photo.filePath)));
          if (!result) continue;
          const heatmapPath = result.heatmap
            ? await this.storage.save(`assessments/${assessmentId}/${photo.id}.heatmap.png`, result.heatmap)
            : photo.heatmapPath;
          await tx.assessmentPhoto.update({
            where: { id: photo.id },
            data: {
              aiLabel: result.label,
              aiConfidence: result.confidence,
              aiProbabilities: result.probabilities,
              aiModelVersion: result.modelVersion,
              heatmapPath,
            },
          });
        } catch (error) {
          this.logger.warn(`Could not classify photo ${photo.id}: ${String(error)}`);
        }
      }
    }
    const photos = await tx.assessmentPhoto.findMany({ where: { assessmentId }, select: { aiProbabilities: true, aiModelVersion: true } });
    const suggestion = combine(
      photos.map((photo) => ({ probabilities: photo.aiProbabilities as Record<string, number> | null, modelVersion: photo.aiModelVersion })),
      this.ai.threshold,
    );
    const assessment = await tx.assessment.findUnique({ where: { id: assessmentId }, select: { changes: true } });
    const damage = (assessment?.changes as Record<string, unknown> | undefined)?.damagePercent;
    await tx.assessment.update({
      where: { id: assessmentId },
      data: suggestion
        ? {
            aiLabel: suggestion.label,
            aiConfidence: suggestion.confidence,
            aiProbabilities: suggestion.probabilities,
            aiSevereProbability: suggestion.severeProbability,
            aiConfident: suggestion.confident,
            aiModelVersion: suggestion.modelVersion,
            aiOverridden: overridden(suggestion.label, suggestion.confident, damage),
          }
        : {
            aiLabel: null,
            aiConfidence: null,
            aiProbabilities: Prisma.DbNull,
            aiSevereProbability: null,
            aiConfident: null,
            aiModelVersion: null,
            aiOverridden: null,
          },
    });
    return suggestion;
  }
}
