import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PERMISSION_KEYS } from '../access/catalog.js';
import { READABLE_NAME, UNREADABLE_NAME_MESSAGE } from '../auth/auth.dto.js';
import { IsStrongPassword } from '../auth/password-policy.js';
import { SECURITY_CATEGORY_KEYS, SECURITY_EVENT_TYPES, type SecurityEventCategory } from '../security/security-log.service.js';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
export const LANDINGS = ['dashboard', 'buildings', 'review', 'costs', 'heritage', 'map', 'edits'] as const;

export class CreateUserDto {
  @Transform(trimmed) @IsEmail() @MaxLength(254) email!: string;
  @Transform(trimmed) @IsString() @MinLength(2) @MaxLength(120) @Matches(READABLE_NAME, { message: UNREADABLE_NAME_MESSAGE }) name!: string;
  @IsString() @MaxLength(200) @IsStrongPassword() password!: string;
  @IsArray() @ArrayUnique() @ArrayMaxSize(10) @IsUUID('all', { each: true }) roleIds!: string[];
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(500) @IsUUID('all', { each: true }) neighborhoodIds?: string[];
  @IsOptional() @IsBoolean() allAreas?: boolean;
  /** Ask for a new password at first sign-in (on by default for accounts an administrator creates). */
  @IsOptional() @IsBoolean() mustChangePassword?: boolean;
}

export class UpdateUserDto {
  @IsOptional() @Transform(trimmed) @IsString() @MinLength(2) @MaxLength(120) @Matches(READABLE_NAME, { message: UNREADABLE_NAME_MESSAGE }) name?: string;
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(10) @IsUUID('all', { each: true }) roleIds?: string[];
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(500) @IsUUID('all', { each: true }) neighborhoodIds?: string[];
  @IsOptional() @IsBoolean() allAreas?: boolean;
}

export class ResetPasswordDto {
  /** Optional: the temporary password. Without one, the API generates a random one and returns it once. */
  @IsOptional() @IsString() @MaxLength(200) @IsStrongPassword() password?: string;
}

export class RoleDto {
  @Transform(trimmed)
  @IsString()
  @Matches(/^[a-z][a-z0-9_]{2,39}$/, { message: 'The role key uses 3–40 lower-case letters, digits or underscores and starts with a letter.' })
  key!: string;
  @Transform(trimmed) @IsString() @MinLength(2) @MaxLength(80) @Matches(READABLE_NAME, { message: UNREADABLE_NAME_MESSAGE }) nameAr!: string;
  @Transform(trimmed) @IsString() @MinLength(2) @MaxLength(80) nameEn!: string;
  @IsOptional() @Transform(trimmed) @IsString() @MaxLength(400) descriptionAr?: string;
  @IsOptional() @Transform(trimmed) @IsString() @MaxLength(400) descriptionEn?: string;
  @IsOptional() @IsIn(LANDINGS) landing?: (typeof LANDINGS)[number];
  @IsArray() @ArrayUnique() @IsIn(PERMISSION_KEYS, { each: true }) permissions!: string[];
}

export class UpdateRoleDto {
  @IsOptional() @Transform(trimmed) @IsString() @MinLength(2) @MaxLength(80) @Matches(READABLE_NAME, { message: UNREADABLE_NAME_MESSAGE }) nameAr?: string;
  @IsOptional() @Transform(trimmed) @IsString() @MinLength(2) @MaxLength(80) nameEn?: string;
  @IsOptional() @Transform(trimmed) @IsString() @MaxLength(400) descriptionAr?: string;
  @IsOptional() @Transform(trimmed) @IsString() @MaxLength(400) descriptionEn?: string;
  @IsOptional() @IsIn(LANDINGS) landing?: (typeof LANDINGS)[number];
  @IsOptional() @IsArray() @ArrayUnique() @IsIn(PERMISSION_KEYS, { each: true }) permissions?: string[];
}

export class NeighborhoodDto {
  @Transform(trimmed) @IsString() @MinLength(2) @MaxLength(120) @Matches(READABLE_NAME, { message: UNREADABLE_NAME_MESSAGE }) name!: string;
  @IsOptional() @Transform(trimmed) @IsString() @MaxLength(120) nameEn?: string;
}

export class UpdateNeighborhoodDto {
  @IsOptional() @Transform(trimmed) @IsString() @MinLength(2) @MaxLength(120) @Matches(READABLE_NAME, { message: UNREADABLE_NAME_MESSAGE }) name?: string;
  @IsOptional() @Transform(trimmed) @IsString() @MaxLength(120) nameEn?: string;
}

export const CURRENCIES = ['USD', 'SYP', 'EUR', 'TRY'] as const;
export class SettingsDto {
  @IsOptional() @IsIn(CURRENCIES) defaultCurrency?: (typeof CURRENCIES)[number];
  @IsOptional() @IsBoolean() showSampleDataBadge?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(365) reviewOverdueDays?: number;
}

export class SecurityQueryDto {
  @Transform(({ value }) => Number(value)) @IsInt() @Min(1) page = 1;
  @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(100) limit = 25;
  @IsOptional() @IsIn(SECURITY_EVENT_TYPES) type?: string;
  /** A group of event types: "access" is every role, area and permission change. */
  @IsOptional() @IsIn(SECURITY_CATEGORY_KEYS) category?: SecurityEventCategory;
  @IsOptional() @IsString() @MaxLength(254) search?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}
