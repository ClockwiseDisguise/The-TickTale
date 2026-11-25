import {
  createInMemoryGameArchiveRepository, createInMemoryGameStatsRepository, createInMemoryLlmRequestRepository,
  createPostgresGameArchiveRepository, createPostgresGameStatsRepository, createPostgresLlmRequestRepository,
} from '@ticktale/persistence';

export function createMemoryRecordRepositories() {
  const gameArchive = createInMemoryGameArchiveRepository();
  return { gameArchive, stats: createInMemoryGameStatsRepository(gameArchive), llmRequests: createInMemoryLlmRequestRepository(gameArchive) };
}

export function createDatabaseRecordRepositories(database: Parameters<typeof createPostgresGameArchiveRepository>[0]) {
  return { gameArchive: createPostgresGameArchiveRepository(database), stats: createPostgresGameStatsRepository(database),
    llmRequests: createPostgresLlmRequestRepository(database) };
}
