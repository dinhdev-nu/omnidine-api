import { imageMimeType } from 'src/modules/media/domain/image-content';

describe('Image content signatures', () => {
  it('recognizes JPEG and PNG bytes without relying on a declared file type', () => {
    expect(imageMimeType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(imageMimeType(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))).toBe(
      'image/png',
    );
  });

  it.each([0x20, 0x4c, 0x58])('recognizes a RIFF WEBP VP8 chunk type %i', (type) => {
    const bytes = Uint8Array.from([
      0x52,
      0x49,
      0x46,
      0x46,
      8,
      0,
      0,
      0,
      0x57,
      0x45,
      0x42,
      0x50,
      0x56,
      0x50,
      0x38,
      type,
    ]);
    expect(imageMimeType(bytes)).toBe('image/webp');
  });

  it('rejects missing, truncated, unrelated and misleading image-like content', () => {
    for (const bytes of [
      new Uint8Array(),
      Uint8Array.from([0xff, 0xd8]),
      Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26]),
      Uint8Array.from(Buffer.from('GIF89a')),
      Uint8Array.from(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),
      Uint8Array.from(Buffer.from('RIFF1234WAVEVP8 ')),
      Uint8Array.from(Buffer.from('RIFF1234WEBPVP8')),
      Uint8Array.from(Buffer.from('RIFF1234WEBPVP8Z')),
    ])
      expect(imageMimeType(bytes)).toBeNull();
  });
});
