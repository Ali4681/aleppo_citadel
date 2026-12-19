import {
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { IsStrongPassword } from './password-policy.js';

/** Sign-in accepts any stored password (older accounts may have short ones; they are then asked to change it). */
export class LoginDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @MinLength(1) @MaxLength(200) password!: string;
}

/**
 * A name made only of '?' (or U+FFFD) means its letters were lost before reaching the API, typically Arabic text
 * passed through a non-UTF-8 Windows code page. Reject it instead of storing "???? ???????".
 */
export const READABLE_NAME = /[^\s?�]/u;
export const UNREADABLE_NAME_MESSAGE = 'The name arrived without readable letters. Send it as UTF-8 text.';

/** The value must equal another property of the same object (a password and its confirmation). */
export function EqualsProperty(property: string, options?: ValidationOptions) {
  return (target: object, propertyName: string) =>
    registerDecorator({
      name: 'equalsProperty',
      target: target.constructor,
      propertyName,
      constraints: [property],
      options,
      validator: { validate: (value: unknown, args: ValidationArguments) => value === (args.object as Record<string, unknown>)[args.constraints[0] as string] },
    });
}

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** PATCH /me: the signed-in user edits their own name and e-mail. Changing the e-mail needs the current password. */
export class UpdateProfileDto {
  @IsOptional() @Transform(trimmed) @IsString() @MinLength(2) @MaxLength(120) @Matches(READABLE_NAME, { message: UNREADABLE_NAME_MESSAGE }) name?: string;
  @IsOptional() @Transform(trimmed) @IsEmail() @MaxLength(254) email?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) currentPassword?: string;
}

/** POST /me/change-password: current password, a new one that meets the policy, and the same new password again. */
export class ChangeOwnPasswordDto {
  @IsString() @MinLength(1) @MaxLength(200) currentPassword!: string;
  @IsString() @MaxLength(200) @IsStrongPassword() newPassword!: string;
  @IsString() @EqualsProperty('newPassword', { message: 'The new password and its confirmation do not match.' }) confirmPassword!: string;
}
