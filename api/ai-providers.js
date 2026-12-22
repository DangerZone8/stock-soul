import { handleProviders } from "../server/kaia.js";

export default { fetch: request => handleProviders(request) };
