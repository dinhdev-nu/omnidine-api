import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RegisterDto } from 'src/modules/auth/dto/register.dto';

describe('Password Unicode and byte limits', () => {
  it.each([
    ['minimum including variation selector', `${'a'.repeat(7)}\uFE0F`, true],
    ['maximum including variation selector', `${'a'.repeat(63)}\uFE0E`, true],
    ['too short', `${'a'.repeat(6)}\uFE0F`, false],
    ['too long', `${'a'.repeat(64)}\uFE0E`, false],
    ['72 UTF-8 bytes', '😀'.repeat(18), true],
    ['76 UTF-8 bytes', '😀'.repeat(19), false],
    ['untrimmed spaces', ' '.repeat(8), true],
  ])('%s', async (_kind, password, expected) => {
    const dto = plainToInstance(RegisterDto, {
      email: 'password@omnidine.test',
      full_name: 'Test',
      password,
    });
    const errors = await validate(dto);
    expect(errors.length === 0).toBe(expected);
  });
});
