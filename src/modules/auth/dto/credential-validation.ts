import { applyDecorators } from '@nestjs/common';
import { IsString, ValidateBy } from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';

export function Password(): PropertyDecorator {
  return applyDecorators(
    IsString(),
    CodePointLength(8, 64),
    ValidateBy({
      name: 'passwordBytes',
      validator: {
        validate: (value: unknown): boolean =>
          typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= 72,
        defaultMessage: (): string => 'Password must contain at most 72 UTF-8 bytes.',
      },
    }),
  );
}
