// This family's hub: the Homestream app with this repo's config.
// .generated/ is written by homestream/app/build.mjs (wrangler build.command).
import { createHub } from "homestream/app/worker/index.js";
import config from "./.generated/hub-config.json";

export default createHub(config);
