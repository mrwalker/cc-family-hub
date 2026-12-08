# Security

## Reporting a problem

Email the address on the maintainer's GitHub profile, or open a
[private security advisory](https://github.com/mrwalker/cc-family-hub/security/advisories/new)
on this repo. Please don't open a public issue for anything that could expose a family's data.
You'll get a reply within a few days.

## What this project protects

A hub holds a family's calendars, photos, and the records it keeps about pets, chores and
trips. The design keeps that data in three places, each with its own gate:

| Where | Gate |
|-------|------|
| The family's private hub repo | Private by the family. Holds config and content, never secrets. |
| The family's Cloudflare account (KV, D1, the Worker) | Cloudflare Access on the hub's domain; the `*.workers.dev` address is off |
| Secrets (`HUB_SECRETS_DIR`, Worker secrets, each screen's token) | Outside every repo. One revocable Access service token per screen. |

The Worker verifies the Access sign-in itself before any write, and takes who made a change
from that token, never from the request. Screens' tokens reach only the read-only stream and
its images. The pipeline's token can publish data and nothing else. The assistant's token
makes one logged, undoable change at a time, within what its chat channel is mapped to.
[docs/architecture.md](docs/architecture.md#who-can-reach-what) has the full table.

## In scope

- A way to read or change a family's data without a sign-in or a valid token
- A token that reaches more than the table above says
- Family data leaving the Worker to a screen that shouldn't have it (emails, calendar ids,
  album links)
- A dependency or build step that could carry secrets into a repo

## Out of scope

- A family that shares its hub repo publicly, or puts secrets in it
- Cloudflare Access misconfiguration on the family's side (the docs say how to set it up)
- The example Rivera family in `workspace.example/`, which is fictional
