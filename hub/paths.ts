/**
 * Where the family workspace and its secrets live.
 *
 * The pipeline runs from a family's hub repo, so the workspace is `./workspace` in
 * the current directory. Set HUB_WORKSPACE (in the environment or in a `.env` file
 * there) to point somewhere else.
 *
 * Secrets (secrets.yaml, google-service-account.json) belong outside every repo.
 * Set HUB_SECRETS_DIR to where they are:
 *
 *   HUB_SECRETS_DIR=~/.config/family-hub      (chmod 700)
 *
 * Without it they are looked for in the workspace's state/ folder, which is
 * gitignored but still inside the repo.
 *
 * Relative paths resolve against the current working directory; a leading ~ is
 * expanded to your home directory. Every other file resolves paths through this one.
 */

import { existsSync } from "fs";
import { homedir } from "os";
import { join, resolve } from "path";

const envFile = join(process.cwd(), ".env");
if (!(process.env.HUB_WORKSPACE && process.env.HUB_SECRETS_DIR) && existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const expand = (p: string) => (p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);

export const WORKSPACE = resolve(expand(process.env.HUB_WORKSPACE || join(process.cwd(), "workspace")));
export const STATE_DIR = join(WORKSPACE, "state");
export const CALENDARS_DIR = join(WORKSPACE, "calendars");
export const SECRETS_DIR = resolve(expand(process.env.HUB_SECRETS_DIR || STATE_DIR));
export const SECRETS_PATH = join(SECRETS_DIR, "secrets.yaml");
export const GOOGLE_KEY_PATH = join(SECRETS_DIR, "google-service-account.json");

/** Absolute path to a file inside the workspace, e.g. ws("trips.yaml"). */
export const ws = (...parts: string[]): string => join(WORKSPACE, ...parts);
