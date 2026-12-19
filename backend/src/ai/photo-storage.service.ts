import { Injectable, Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';

export type PhotoFileKind = 'image' | 'heatmap';

/** Signed photo links stay valid for a day, rounded to the hour so a link is stable (and cacheable) within that hour. */
const LINK_SECONDS = 24 * 60 * 60;

/** The upload directory: UPLOAD_DIR, or uploads/ under the directory the API is started from. */
export const uploadRoot = () => resolve(process.cwd(), process.env.UPLOAD_DIR ?? 'uploads');

/**
 * Assessment photos on the server's disk (uploads/assessments/<assessmentId>/<photoId>.jpg and .heatmap.png).
 * Files are never served by a static handler: clients get short-lived links signed with an HMAC of the server secret,
 * handed out only after the access and area checks of the assessment they belong to (an <img> cannot send a token).
 */
@Injectable()
export class PhotoStorageService {
  private readonly logger = new Logger(PhotoStorageService.name);
  private readonly secret = `assessment-photo-link:${process.env.JWT_SECRET ?? ''}`;

  /** Writes a file under the upload root and returns its path relative to it (stored in the database). */
  async save(relativePath: string, data: Buffer) {
    const absolute = this.absolute(relativePath);
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, data);
    return relativePath.split(sep).join('/');
  }

  async remove(relativePath: string | null | undefined) {
    if (!relativePath) return;
    await rm(this.absolute(relativePath), { force: true }).catch((error: unknown) => this.logger.warn(`Could not delete ${relativePath}: ${String(error)}`));
  }

  async removeAssessment(assessmentId: string) {
    await rm(this.absolute(`assessments/${assessmentId}`), { recursive: true, force: true }).catch((error: unknown) =>
      this.logger.warn(`Could not delete the photos of ${assessmentId}: ${String(error)}`),
    );
  }

  /** The absolute path of a stored file; refuses anything that would leave the upload root. */
  absolute(relativePath: string) {
    const root = uploadRoot();
    const absolute = resolve(root, relativePath);
    const inside = relative(root, absolute);
    if (!inside || inside.startsWith('..') || resolve(root, inside) !== absolute) throw new Error('Path outside the upload directory.');
    return absolute;
  }

  /** A link relative to the API base (…/api/v1), e.g. /files/assessment-photos/<id>/image?exp=…&sig=… */
  link(photoId: string, kind: PhotoFileKind, now = Date.now()) {
    const hour = 3_600_000;
    const exp = (Math.ceil(now / hour) * hour) / 1000 + LINK_SECONDS;
    return `/files/assessment-photos/${photoId}/${kind}?exp=${exp}&sig=${this.sign(photoId, kind, exp)}`;
  }

  verify(photoId: string, kind: string, exp: string | undefined, sig: string | undefined, now = Date.now()) {
    const expires = Number(exp);
    if (!sig || !Number.isInteger(expires) || expires * 1000 < now || (kind !== 'image' && kind !== 'heatmap')) return false;
    const expected = Buffer.from(this.sign(photoId, kind, expires));
    const given = Buffer.from(sig);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  private sign(photoId: string, kind: string, exp: number) {
    return createHmac('sha256', this.secret).update(`${photoId}:${kind}:${exp}`).digest('base64url');
  }
}
