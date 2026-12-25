import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI;
if (!uri) {
  throw new Error(
    "Missing MONGODB_URI. Copy .env.example to .env and fill it in.",
  );
}

// Reusable singleton: exactly one MongoClient (and one connect attempt)
// for the whole process. Concurrent requests share the same promise.
// Never close this client per request — that causes MongoTopologyClosedError.
// It is closed only during graceful shutdown (see index.js).
const globalForMongo = globalThis;

export const mongoClient =
  globalForMongo.__pizzahubMongoClient ?? new MongoClient(uri);
globalForMongo.__pizzahubMongoClient = mongoClient;

let clientPromise =
  globalForMongo.__pizzahubMongoClientPromise ?? null;

export function getMongoClient() {
  if (!clientPromise) {
    clientPromise = mongoClient.connect();
    globalForMongo.__pizzahubMongoClientPromise = clientPromise;
    // Don't cache a rejected promise forever; allow the next call to retry.
    clientPromise.catch(() => {
      clientPromise = null;
      globalForMongo.__pizzahubMongoClientPromise = null;
    });
  }
  return clientPromise;
}

export async function getDb() {
  const client = await getMongoClient();
  // `db(undefined)` falls back to the database named in MONGODB_URI.
  return client.db(process.env.MONGODB_DB_NAME || undefined);
}

export async function closeMongoClient() {
  if (clientPromise) {
    try {
      await clientPromise;
    } catch {
      // Nothing to close if the connection never succeeded.
    }
  }
  clientPromise = null;
  globalForMongo.__pizzahubMongoClientPromise = null;
  await mongoClient.close();
}
