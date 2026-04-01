import { safeStorage, app } from "electron";
import * as fs from "node:fs";
import * as path from "node:path";
import log from "electron-log";

const logger = log.scope("secrets_manager");

// ─── SecretsManager ───────────────────────────────────────────────────────────
//
// M47 rationale: avoids keytar + electron-rebuild by using Electron's built-in
// safeStorage API which delegates to the OS keychain/encryptor:
//   - macOS: Keychain
//   - Linux: libsecret / Gnome Keyring / KWallet
//   - Windows: DPAPI
//
// Secrets are stored as a JSON map on disk:
//   "<userData>/brain-secrets.enc.json"
//   Key format: "service:key" → base64(encryptedBuffer)
//
// IMPORTANT: This module must only be imported from the Electron main process.

export interface SecretKey {
  service: string;
  key: string;
}

// Internal shape of the persisted JSON file
type SecretsStore = Record<string, string>; // "service:key" → base64

// ─── Helpers ─────────────────────────────────────────────────────────────────

function storeFilePath(): string {
  return path.join(app.getPath("userData"), "brain-secrets.enc.json");
}

function composeKey(service: string, key: string): string {
  return `${service}:${key}`;
}

// ─── SecretsManager class ─────────────────────────────────────────────────────

export class SecretsManager {
  // ── Persistence helpers ────────────────────────────────────────────────────

  private loadStore(): SecretsStore {
    const filePath = storeFilePath();
    try {
      if (!fs.existsSync(filePath)) {
        return {};
      }
      const raw = fs.readFileSync(filePath, { encoding: "utf-8" });
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        logger.warn("secrets_manager: store file had unexpected shape — resetting");
        return {};
      }
      // Validate that all values are strings
      const store: SecretsStore = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string") {
          store[k] = v;
        } else {
          logger.warn(`secrets_manager: skipping non-string value for key "${k}"`);
        }
      }
      return store;
    } catch (err) {
      logger.error("secrets_manager: failed to load store", err);
      return {};
    }
  }

  private saveStore(store: SecretsStore): void {
    const filePath = storeFilePath();
    try {
      fs.writeFileSync(filePath, JSON.stringify(store, null, 2), {
        encoding: "utf-8",
        mode: 0o600, // owner read/write only
      });
    } catch (err) {
      logger.error("secrets_manager: failed to save store", err);
      throw new Error(`SecretsManager: could not persist secrets store — ${String(err)}`);
    }
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  /**
   * Returns true if the OS encryption backend is available.
   * On Linux this may return false if no keyring daemon is running.
   */
  isAvailable(): boolean {
    return safeStorage.isEncryptionAvailable();
  }

  /**
   * Encrypts `value` using the OS keychain and persists it.
   * Throws if safeStorage is unavailable.
   */
  async setSecret(service: string, key: string, value: string): Promise<void> {
    if (!this.isAvailable()) {
      throw new Error(
        "SecretsManager.setSecret: safeStorage encryption is not available on this platform/session. " +
          "Ensure a keyring daemon is running (Linux) or that the app is running in a user session."
      );
    }

    const encryptedBuffer: Buffer = safeStorage.encryptString(value);
    const b64 = encryptedBuffer.toString("base64");
    const store = this.loadStore();
    store[composeKey(service, key)] = b64;
    this.saveStore(store);

    logger.info(`secrets_manager: stored secret for "${service}:${key}"`);
  }

  /**
   * Decrypts and returns the secret for the given service/key pair.
   * Returns null if the key does not exist.
   * Throws if safeStorage is unavailable.
   */
  async getSecret(service: string, key: string): Promise<string | null> {
    if (!this.isAvailable()) {
      throw new Error(
        "SecretsManager.getSecret: safeStorage encryption is not available on this platform/session. " +
          "Ensure a keyring daemon is running (Linux) or that the app is running in a user session."
      );
    }

    const store = this.loadStore();
    const b64 = store[composeKey(service, key)];
    if (b64 === undefined) {
      return null;
    }

    try {
      const encryptedBuffer = Buffer.from(b64, "base64");
      const decrypted = safeStorage.decryptString(encryptedBuffer);
      return decrypted;
    } catch (err) {
      logger.error(
        `secrets_manager: failed to decrypt secret for "${service}:${key}"`,
        err
      );
      throw new Error(
        `SecretsManager.getSecret: decryption failed for "${service}:${key}" — ${String(err)}`
      );
    }
  }

  /**
   * Removes the secret for the given service/key pair.
   * No-op if the key does not exist.
   */
  async deleteSecret(service: string, key: string): Promise<void> {
    const store = this.loadStore();
    const composed = composeKey(service, key);

    if (!(composed in store)) {
      logger.debug(`secrets_manager: deleteSecret — key "${composed}" not found, no-op`);
      return;
    }

    delete store[composed];
    this.saveStore(store);

    logger.info(`secrets_manager: deleted secret for "${service}:${key}"`);
  }

  /**
   * Returns all stored service/key pairs WITHOUT their values.
   */
  listKeys(): SecretKey[] {
    const store = this.loadStore();
    return Object.keys(store).map((composed) => {
      const separatorIndex = composed.indexOf(":");
      if (separatorIndex === -1) {
        // Malformed key — surface it as-is with empty key field
        logger.warn(`secrets_manager: malformed store key "${composed}"`);
        return { service: composed, key: "" };
      }
      return {
        service: composed.slice(0, separatorIndex),
        key: composed.slice(separatorIndex + 1),
      };
    });
  }
}

// ─── Singleton ────────────────────────────────────────────────────────────────

export const secretsManager = new SecretsManager();
