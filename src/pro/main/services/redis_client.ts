import { createClient, type RedisClientType } from "redis";
import log from "electron-log";
import { INFRA } from "@/lib/infra_urls";

const logger = log.scope("redis_client");

/**
 * RedisClientFactory — M47 Singleton Pattern
 *
 * Manages a single connection to the OneBrain local Redis instance (port 6380).
 * Replaces dynamic connect/disconnect patterns in BudgetGuard and GapDetector.
 */
class RedisClientFactory {
  private static instance: RedisClientFactory;
  private client: RedisClientType | null = null;
  private isConnecting = false;

  private constructor() {}

  public static getInstance(): RedisClientFactory {
    if (!RedisClientFactory.instance) {
      RedisClientFactory.instance = new RedisClientFactory();
    }
    return RedisClientFactory.instance;
  }

  /**
   * Returns the Redis client. Initializes and connects if necessary.
   */
  public async getClient(): Promise<RedisClientType> {
    if (this.client?.isOpen) {
      return this.client;
    }

    if (this.isConnecting) {
      // Wait for existing connection attempt
      while (this.isConnecting) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (this.client?.isOpen) return this.client;
    }

    return this.connect();
  }

  private async connect(): Promise<RedisClientType> {
    this.isConnecting = true;
    try {
      logger.info(`Redis: connecting to ${INFRA.redis.url}...`);
      
      const newClient = createClient({
        url: INFRA.redis.url,
        socket: {
          reconnectStrategy: (retries) => {
            if (retries > 10) {
              logger.error("Redis: max reconnection retries reached");
              return new Error("Max retries reached");
            }
            return Math.min(retries * 100, 3000);
          }
        }
      }) as RedisClientType;

      newClient.on("error", (err) => logger.error("Redis Client Error", err));
      newClient.on("connect", () => logger.info("Redis: connection established"));
      newClient.on("ready", () => logger.info("Redis: client ready"));
      newClient.on("reconnecting", () => logger.warn("Redis: reconnecting..."));

      await newClient.connect();
      this.client = newClient;
      return this.client;
    } catch (err) {
      logger.error("Redis: connection failed", err);
      this.isConnecting = false;
      throw err;
    } finally {
      this.isConnecting = false;
    }
  }

  public async disconnect(): Promise<void> {
    if (this.client) {
      logger.info("Redis: disconnecting...");
      await this.client.disconnect();
      this.client = null;
    }
  }
}

export const redisFactory = RedisClientFactory.getInstance();

/** Helper for easy access */
export const getRedisClient = () => redisFactory.getClient();
