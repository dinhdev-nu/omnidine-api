import { once } from 'node:events';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  MULTIPART_BODY_LIMIT,
  MultipartByteLimitTransform,
} from 'src/infrastructure/http/multipart-byte-limit.transform';

describe('multipart byte limit stream', () => {
  it('passes an exact-limit body unchanged across arbitrary chunk boundaries', async () => {
    const input = [Buffer.alloc(MULTIPART_BODY_LIMIT - 4, 'a'), Buffer.from('abcd')];
    let bytes = 0;
    let lastChunk: Buffer | undefined;
    await pipeline(
      Readable.from(input),
      new MultipartByteLimitTransform(),
      new Writable({
        write(chunk: unknown, _encoding, callback) {
          if (!Buffer.isBuffer(chunk)) {
            callback(new Error('Expected raw bytes.'));
            return;
          }
          bytes += chunk.length;
          lastChunk = chunk;
          callback();
        },
      }),
    );
    expect(bytes).toBe(MULTIPART_BODY_LIMIT);
    expect(lastChunk).toEqual(Buffer.from('abcd'));
  });

  it('does not forward the chunk that crosses the combined byte limit', async () => {
    const counter = new MultipartByteLimitTransform();
    const error = once(counter, 'error');
    let forwarded = 0;
    counter.on('data', (chunk: unknown) => {
      if (Buffer.isBuffer(chunk)) forwarded += chunk.length;
    });
    counter.write(Buffer.alloc(MULTIPART_BODY_LIMIT));
    counter.end(Buffer.from('x'));
    expect(await error).toMatchObject([
      { errorCode: 'VALIDATION_001', details: { reason: 'PAYLOAD_TOO_LARGE' } },
    ]);
    expect(forwarded).toBe(MULTIPART_BODY_LIMIT);
  });

  it('rejects an oversized first chunk before forwarding bytes to the parser', async () => {
    const counter = new MultipartByteLimitTransform();
    const error = once(counter, 'error');
    const onData = jest.fn();
    counter.on('data', onData);
    counter.end(Buffer.alloc(MULTIPART_BODY_LIMIT + 1));
    expect(await error).toMatchObject([{ errorCode: 'VALIDATION_001' }]);
    expect(onData).not.toHaveBeenCalled();
  });
});
