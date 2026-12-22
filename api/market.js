import { handleMarket } from "../server/market.js";

export default { fetch: request => handleMarket(request) };
