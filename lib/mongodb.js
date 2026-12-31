import "dotenv/config";
import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI;

if (!uri) {
  throw new Error(
    "Missing MONGODB_URI. Please check your server/.env file.",
  );
}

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

    clientPromise.catch(() => {
      clientPromise = null;
      globalForMongo.__pizzahubMongoClientPromise = null;
    });
  }

  return clientPromise;
}

export async function getDb() {
  const client = await getMongoClient();

  return client.db(process.env.MONGODB_DB_NAME || undefined);
}

export async function closeMongoClient() {
  if (clientPromise) {
    try {
      await clientPromise;
    } catch {
      // Connection failed; nothing to close.
    }
  }

  clientPromise = null;
  globalForMongo.__pizzahubMongoClientPromise = null;

  await mongoClient.close();
}