import { env } from './config/env';
import { connectDb, disconnectDb } from './config/db';
import { createApp } from './app';
import { OllamaClient } from './llm/OllamaClient';
import { backfillAnalysis, startAnalysisWorker } from './modules/analysis/analysis.worker';
import { createAnalyzer } from './modules/analysis/createAnalyzer';
import { Movie } from './modules/movies/movie.model';
import { Review } from './modules/reviews/review.model';
import { User } from './modules/users/user.model';

async function main(): Promise<void> {
  await connectDb(env.MONGODB_URI);
  // Wait for the unique indexes: until they exist, duplicates could slip in. A failed index stops the startup.
  await Promise.all([User.init(), Movie.init(), Review.init()]);
  await backfillAnalysis();
  const llm = new OllamaClient({ baseUrl: env.OLLAMA_URL, model: env.OLLAMA_MODEL, timeoutMs: env.LLM_TIMEOUT_MS });
  const stopWorker = startAnalysisWorker(createAnalyzer(env.ANALYSIS_STRATEGY, llm));

  // Express passes a failure to listen (such as a port in use) to this callback.
  const server = createApp().listen(env.PORT, (err?: Error) => {
    if (err) {
      console.error('Failed to start server', err);
      process.exit(1);
    }
    console.log(`Movie Reviews API listening on http://localhost:${env.PORT}`);
    console.log(`Swagger UI: http://localhost:${env.PORT}/api-docs`);
    console.log(`Review analysis: ${env.ANALYSIS_STRATEGY}`);
  });

  // Graceful shutdown: stop accepting connections, let in-flight requests finish, then close MongoDB.
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return; // a second signal (e.g. SIGINT then SIGTERM) must not start another shutdown
    shuttingDown = true;
    console.log(`${signal} received, shutting down...`);
    const force = setTimeout(() => process.exit(1), 10_000).unref();
    const workerStopped = stopWorker();
    server.close(async () => {
      try {
        // A review that is cut off by the 10-second limit stays pending and is analyzed after the restart.
        await workerStopped;
        await disconnectDb();
        clearTimeout(force);
        process.exit(0);
      } catch (err) {
        console.error('Error while closing the database connection', err);
        process.exit(1);
      }
    });
    // Idle keep-alive connections (e.g. an open Swagger UI tab) would otherwise hold server.close() open.
    server.closeIdleConnections();
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Failed to start server', err);
  process.exit(1);
});
