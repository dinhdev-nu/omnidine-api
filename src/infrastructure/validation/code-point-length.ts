import { ValidateBy } from 'class-validator';

export function hasCodePointLength(value: unknown, min: number, max: number): boolean {
  if (typeof value !== 'string') return false;
  // OpenAPI string length counts code points, including variation selectors.
  const length = Array.from(value).length;
  return length >= min && length <= max;
}

export function CodePointLength(min: number, max: number): PropertyDecorator {
  return ValidateBy({
    name: 'codePointLength',
    constraints: [min, max],
    validator: {
      validate: (value: unknown): boolean => hasCodePointLength(value, min, max),
      defaultMessage: (): string => `$property must contain between ${min} and ${max} characters.`,
    },
  });
}
