import { handleTip } from "../server/kaia.js";

export default { fetch: request => handleTip(request) };
