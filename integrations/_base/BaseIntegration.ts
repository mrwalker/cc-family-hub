/**
 * Abstract base class providing common helpers for all integrations.
 */

import { readFileSync, existsSync } from "fs";
import { join } from "path";
import yaml from "js-yaml";
import { SECRETS_PATH } from "../../hub/paths.js";


export abstract class BaseIntegration {
  abstract readonly id: string;
  abstract readonly displayName: string;

  abstract healthCheck(): Promise<void>;

  /**
   * Load this integration's secrets from secrets.yaml in HUB_SECRETS_DIR.
   * Returns the object at the key matching this integration's ID.
   */
  protected loadSecrets<T = Record<string, string>>(): T {
    if (!existsSync(SECRETS_PATH)) {
      throw new Error(
        `${SECRETS_PATH} not found. ` +
          `Create it from secrets.example.yaml (in your hub repo) in HUB_SECRETS_DIR; see .env.example.`
      );
    }
    const all = yaml.load(readFileSync(SECRETS_PATH, "utf8")) as Record<string, unknown>;
    const secrets = all[this.id];
    if (!secrets) {
      throw new Error(
        `No secrets found for integration "${this.id}" in ${SECRETS_PATH}.`
      );
    }
    return secrets as T;
  }

  /**
   * Assert that all required secret keys are present.
   */
  protected requireSecretKeys(secrets: Record<string, unknown>, keys: string[]): void {
    const missing = keys.filter((k) => !secrets[k]);
    if (missing.length > 0) {
      throw new Error(
        `Integration "${this.id}" is missing required secrets: ${missing.join(", ")}`
      );
    }
  }
}
