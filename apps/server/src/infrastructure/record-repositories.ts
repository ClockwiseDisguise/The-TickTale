import {
  createInMemoryGameArchiveRepository, createInMemoryGameStatsRepository, createInMemoryLlmRequestRepository,
  createPostgresGameArchiveRepository, createPostgresGameStatsRepository, createPostgresLlmRequestRepository,
} from '@ticktale/persistence';

export function createMemoryRecordRepositories(accounts?: Parameters<typeof createInMemoryGameArchiveRepository>[0]) {
  const gameArchive = createInMemoryGameArchiveRepository(accounts);
  return { gameArchive, stats: createInMemoryGameStatsRepository(gameArchive), llmRequests: createInMemoryLlmRequestRepository(gameArchive) };
}

export function createDatabaseRecordRepositories(database: Parameters<typeof createPostgresGameArchiveRepository>[0]) {
  return { gameArchive: createPostgresGameArchiveRepository(database), stats: createPostgresGameStatsRepository(database),
    llmRequests: createPostgresLlmRequestRepository(database) };
}
