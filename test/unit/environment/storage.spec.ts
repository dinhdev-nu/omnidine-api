import { randomUUID } from 'node:crypto';
import { existsSync, promises as filesystem } from 'node:fs';
import { homedir } from 'node:os';
import {
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep,
} from 'node:path';
import {
  externalEnvironmentDirectory,
  isInsideRepository,
} from '../../../scripts/environment-storage';

describe('environment output storage boundaries', () => {
  const repository = resolve(__dirname, '..', '..', '..');
  let storageRoot: string;
  let scratchDirectory: string | undefined;

  beforeAll(async () => {
    storageRoot = await externalEnvironmentDirectory(
      process.env.OMNIDINE_STORAGE_TEST_ROOT ??
        process.env.OMNIDINE_OUTPUT_DIR ??
        join(
          process.env.CODEX_HOME ?? join(homedir(), '.codex'),
          'test-artifacts',
          'omnidine',
        ),
    );
    scratchDirectory = await filesystem.mkdtemp(
      join(storageRoot, 'storage-boundary-'),
    );
  });

  afterAll(async () => {
    if (!scratchDirectory) return;
    const actual = await filesystem.realpath(scratchDirectory);
    const difference = relative(storageRoot, actual);
    if (
      difference === '' ||
      difference === '..' ||
      difference.startsWith(`..${sep}`) ||
      isAbsolute(difference)
    ) {
      throw new Error(
        'Refusing to clean a storage test path outside its Codex scratch root.',
      );
    }
    await filesystem.rm(actual, { recursive: true, force: true });
  });

  function scratch(): string {
    if (!scratchDirectory)
      throw new Error('The Codex scratch directory was not initialized.');
    return scratchDirectory;
  }

  it.each([
    { name: 'the repository itself', target: repository, expected: true },
    {
      name: 'a nested child',
      target: join(repository, 'output', 'logs'),
      expected: true,
    },
    {
      name: 'a child beginning with two dots',
      target: join(repository, '..artifacts'),
      expected: true,
    },
    {
      name: 'the parent directory',
      target: dirname(repository),
      expected: false,
    },
    {
      name: 'a sibling sharing its prefix',
      target: `${repository}-archive`,
      expected: false,
    },
  ])(
    'classifies $name without using filesystem state',
    ({ target, expected }) => {
      expect(isInsideRepository(repository, target)).toBe(expected);
    },
  );

  (process.platform === 'win32' ? it : it.skip)(
    'treats another Windows drive as external',
    () => {
      const otherDrive = parse(repository).root.toUpperCase().startsWith('C:')
        ? 'D:'
        : 'C:';
      expect(
        isInsideRepository(repository, `${otherDrive}\\codex-output`),
      ).toBe(false);
    },
  );

  it('rejects a relative output path before creating anything', async () => {
    const mkdir = jest
      .spyOn(filesystem, 'mkdir')
      .mockRejectedValue(new Error('Unexpected mkdir'));
    try {
      await expect(
        externalEnvironmentDirectory('relative-output'),
      ).rejects.toThrow('absolute path');
      expect(mkdir).not.toHaveBeenCalled();
    } finally {
      mkdir.mockRestore();
    }
  });

  it('rejects an in-repository output path before mkdir, leaving its missing parent absent', async () => {
    const parent = join(repository, `codex-storage-rejection-${randomUUID()}`);
    const target = join(parent, 'logs');
    expect(existsSync(parent)).toBe(false);
    const mkdir = jest
      .spyOn(filesystem, 'mkdir')
      .mockRejectedValue(new Error('Unexpected mkdir'));
    try {
      await expect(externalEnvironmentDirectory(target)).rejects.toThrow(
        'outside the repository',
      );
      expect(mkdir).not.toHaveBeenCalled();
      expect(existsSync(parent)).toBe(false);
      expect(existsSync(target)).toBe(false);
    } finally {
      mkdir.mockRestore();
    }
  });

  it('rejects a missing child reached through an external junction into the repository before mkdir', async () => {
    const junction = join(scratch(), 'repository-junction');
    const missingName = `codex-storage-junction-rejection-${randomUUID()}`;
    const repositoryChild = join(repository, missingName);
    await filesystem.symlink(
      repository,
      junction,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    expect(existsSync(repositoryChild)).toBe(false);
    const mkdir = jest
      .spyOn(filesystem, 'mkdir')
      .mockRejectedValue(new Error('Unexpected mkdir'));
    try {
      await expect(
        externalEnvironmentDirectory(join(junction, missingName, 'logs')),
      ).rejects.toThrow('resolves inside the repository');
      expect(mkdir).not.toHaveBeenCalled();
      expect(existsSync(repositoryChild)).toBe(false);
    } finally {
      mkdir.mockRestore();
      await filesystem.unlink(junction);
    }
  });

  it('preserves an existing external output root and its contents on repeated calls', async () => {
    const directory = join(scratch(), 'existing-output');
    await filesystem.mkdir(directory);
    const marker = join(directory, 'keep.txt');
    await filesystem.writeFile(marker, 'existing Codex output');
    const actual = await filesystem.realpath(directory);
    expect(await externalEnvironmentDirectory(directory)).toBe(actual);
    expect(await externalEnvironmentDirectory(directory)).toBe(actual);
    expect(await filesystem.readFile(marker, 'utf8')).toBe(
      'existing Codex output',
    );
    expect(await filesystem.readdir(directory)).toEqual(['keep.txt']);
  });

  it('creates exactly the requested nested directory below an existing external ancestor', async () => {
    const directory = join(scratch(), 'new-output', 'nested', 'logs');
    const actual = await externalEnvironmentDirectory(directory);
    expect(actual).toBe(await filesystem.realpath(directory));
    expect((await filesystem.stat(actual)).isDirectory()).toBe(true);
    expect(await filesystem.readdir(actual)).toEqual([]);
  });
});
