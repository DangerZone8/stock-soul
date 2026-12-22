import { handleChat } from "../server/kaia.js";

export default { fetch: request => handleChat(request) };
