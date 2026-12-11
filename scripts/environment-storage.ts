import { mkdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export function isInsideRepository(
  repository: string,
  target: string,
): boolean {
  const difference = relative(repository, target);
  return (
    difference === '' ||
    (difference !== '..' &&
      !difference.startsWith(`..${sep}`) &&
      !isAbsolute(difference))
  );
}

export async function externalEnvironmentDirectory(
  directory: string,
): Promise<string> {
  if (!isAbsolute(directory))
    throw new Error(
      'Environment storage must use an absolute path outside the repository.',
    );
  const repository = await realpath(resolve(__dirname, '..'));
  const absolute = resolve(directory);
  if (isInsideRepository(repository, absolute))
    throw new Error('Environment storage must stay outside the repository.');
  // Resolve existing ancestors before mkdir, including junctions with a missing child.
  let ancestor = absolute;
  const missing: string[] = [];
  while (true) {
    try {
      const actual = join(await realpath(ancestor), ...missing.reverse());
      if (isInsideRepository(repository, actual))
        throw new Error('Environment storage resolves inside the repository.');
      await mkdir(actual, { recursive: true });
      return await realpath(actual);
    } catch (error: unknown) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        error.code !== 'ENOENT'
      )
        throw error;
      const parent = dirname(ancestor);
      if (parent === ancestor) throw error;
      missing.push(relative(parent, ancestor));
      ancestor = parent;
    }
  }
}
