// patch_fe_pool_avax — verifyBuilt refuses anything that is not exactly the trade the user asked for,
// at the price they were shown (patch_fe_quote_bound).
import { describe, it, expect } from "vitest";
import { encodeFunctionData, parseUnits } from "viem";
import { verifyBuilt as verify, type PoolRoutes } from "../components/AvaxTradePanel";

const routes: PoolRoutes = {
  configured: true, router: "0x60aE616a2155Ee3d9A68541Ba4544862310933d4", native: "AVAX",
  tokens: { wavax: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7", usdc: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", vsp: "0x0273B4D58E8991f71fC28d0377424d03d7c3b173" },
  routes: { AVAX: true, USDC: true }, defaultSlippageBps: 50, maxSlippageBps: 500,
};
const ME = "0xf7a344aA311Cbb58BDA4C7953618675BCBa284a6";
const abi = [
  { type: "function", name: "swapExactAVAXForTokens", stateMutability: "payable",
    inputs: [{ name: "amountOutMin", type: "uint256" }, { name: "path", type: "address[]" }, { name: "to", type: "address" }, { name: "deadline", type: "uint256" }], outputs: [{ type: "uint256[]" }] },
  { type: "function", name: "swapExactTokensForAVAX", stateMutability: "nonpayable",
    inputs: [{ name: "amountIn", type: "uint256" }, { name: "amountOutMin", type: "uint256" }, { name: "path", type: "address[]" }, { name: "to", type: "address" }, { name: "deadline", type: "uint256" }], outputs: [{ type: "uint256[]" }] },
] as const;
const t = routes.tokens;
const buyPath = [t.wavax, t.usdc, t.vsp] as `0x${string}`[];
const sellPath = [t.vsp, t.usdc, t.wavax] as `0x${string}`[];
const one = parseUnits("1", 18);
const quote = {} as never;
const NOW = 1_800_000_000;            // the clock at signing
const DEADLINE = BigInt(NOW + 600);   // what an honest build sets
const SHOWN_BUY = (100n * one).toString();        // "Minimum received" on screen for the buy below
const SHOWN_SELL = (5n * 10n ** 15n).toString();  // and for the sell
// every existing case runs against the quote on screen and a fixed clock
const verifyBuilt = (b: Parameters<typeof verify>[0], r: PoolRoutes, side: "buy" | "sell", amt: bigint, to: string,
  shown: string = side === "buy" ? SHOWN_BUY : SHOWN_SELL, now: number = NOW) => verify(b, r, side, amt, to, shown, now);

function buy(over: Partial<{ to: string; value: string; minOut: bigint; path: `0x${string}`[]; recipient: string; deadline: bigint }> = {}) {
  const minOut = over.minOut ?? 100n * one;
  const data = encodeFunctionData({ abi, functionName: "swapExactAVAXForTokens", args: [minOut, over.path ?? buyPath, (over.recipient ?? ME) as `0x${string}`, over.deadline ?? DEADLINE] });
  return { to: over.to ?? routes.router, data, value: over.value ?? one.toString(), fn: "swapExactAVAXForTokens", path: buyPath, amountIn: one.toString(), minOut: minOut.toString(), deadline: Number(over.deadline ?? DEADLINE), quote };
}

describe("verifyBuilt (buy with AVAX)", () => {
  it("accepts the exact trade", () => { expect(verifyBuilt(buy(), routes, "buy", one, ME)).toBeNull(); });
  it("refuses another destination", () => { expect(verifyBuilt(buy({ to: ME }), routes, "buy", one, ME)).toMatch(/router/); });
  it("refuses a different attached value", () => { expect(verifyBuilt(buy({ value: (2n * one).toString() }), routes, "buy", one, ME)).toMatch(/attached AVAX/); });
  it("refuses a wrong path", () => { expect(verifyBuilt(buy({ path: [t.wavax, t.vsp] as `0x${string}`[] }), routes, "buy", one, ME)).toMatch(/path/); });
  it("refuses another recipient", () => { expect(verifyBuilt(buy({ recipient: routes.router }), routes, "buy", one, ME)).toMatch(/recipient/); });
  it("refuses a sell function on a buy", () => {
    const data = encodeFunctionData({ abi, functionName: "swapExactTokensForAVAX", args: [one, 1n, sellPath, ME, DEADLINE] });
    expect(verifyBuilt({ ...buy(), data }, routes, "buy", one, ME)).toMatch(/unexpected function/);
  });
});

describe("verifyBuilt (sell for AVAX)", () => {
  const sell = (minOut: bigint = 5n * 10n ** 15n, deadline: bigint = DEADLINE) => {
    const data = encodeFunctionData({ abi, functionName: "swapExactTokensForAVAX", args: [one, minOut, sellPath, ME, deadline] });
    return { to: routes.router, data, value: "0", fn: "swapExactTokensForAVAX", path: sellPath, amountIn: one.toString(), minOut: minOut.toString(), deadline: Number(deadline),
      approve: { token: t.vsp, spender: routes.router, amount: one.toString() }, quote };
  };
  it("accepts the exact trade", () => { expect(verifyBuilt(sell(), routes, "sell", one, ME)).toBeNull(); });
  it("refuses an approval to anyone but the router", () => {
    expect(verifyBuilt({ ...sell(), approve: { token: t.vsp, spender: ME, amount: one.toString() } }, routes, "sell", one, ME)).toMatch(/approval/);
  });
  it("refuses attached AVAX on a sell", () => { expect(verifyBuilt({ ...sell(), value: "1" }, routes, "sell", one, ME)).toMatch(/must not attach/); });
  it("refuses a minimum of 1 wei when the screen showed 0.005 AVAX", () => {
    expect(verifyBuilt(sell(1n), routes, "sell", one, ME)).toMatch(/below the one shown/);
  });
  it("refuses a deadline years away", () => {
    expect(verifyBuilt(sell(undefined, BigInt(NOW + 10 * 365 * 86400)), routes, "sell", one, ME)).toMatch(/deadline/);
  });
});

// patch_fe_quote_bound (reported by Rachman Syarifudin, 2026-12-15): the signed minimum and deadline are held to
// the quote on screen. Before, a build whose calldata and stated minOut agreed at 1 wei passed.
describe("verifyBuilt holds the build to the quote on screen", () => {
  const shown = (995n * one / 10n).toString();   // "Minimum received: 99.5 VSP"
  const check = (over: Parameters<typeof buy>[0], now = NOW) => verify(buy(over), routes, "buy", one, ME, shown, now);

  it("accepts the honest build", () => { expect(check({ minOut: 995n * one / 10n })).toBeNull(); });
  it("refuses a minimum of 1 wei with a deadline 10 years out", () => {
    expect(check({ minOut: 1n, deadline: BigInt(NOW + 10 * 365 * 86400) })).toMatch(/below the one shown/);
  });
  it("accepts a minimum up to 2 % below the one shown, and refuses beyond", () => {
    const floor = (995n * one / 10n) * 9_800n / 10_000n;
    expect(check({ minOut: floor })).toBeNull();
    expect(check({ minOut: floor - 1n })).toMatch(/below the one shown/);
  });
  it("accepts a minimum above the one shown (the price moved in the user's favour)", () => {
    expect(check({ minOut: 100n * one })).toBeNull();
  });
  it("refuses a deadline that is too far away, already passed, or about to pass", () => {
    expect(check({ minOut: 100n * one, deadline: BigInt(NOW + 600 * 3 + 61) })).toMatch(/deadline/);
    expect(check({ minOut: 100n * one, deadline: BigInt(NOW + 600 * 3 + 60) })).toBeNull();
    expect(check({ minOut: 100n * one, deadline: BigInt(NOW - 1) })).toMatch(/deadline/);
    expect(check({ minOut: 100n * one, deadline: BigInt(NOW + 29) })).toMatch(/deadline/);
  });
  it("uses the server's deadline setting when it sends one", () => {
    const r = { ...routes, defaultDeadlineS: 1200 };
    expect(verify(buy({ deadline: BigInt(NOW + 3000) }), r, "buy", one, ME, SHOWN_BUY, NOW)).toBeNull();
    expect(verify(buy({ deadline: BigInt(NOW + 3000) }), routes, "buy", one, ME, SHOWN_BUY, NOW)).toMatch(/deadline/);
  });
  it("refuses when the screen has no minimum to hold it to", () => {
    expect(verify(buy(), routes, "buy", one, ME, "0", NOW)).toMatch(/no minimum/);
    expect(verify(buy(), routes, "buy", one, ME, "", NOW)).toMatch(/no minimum/);
  });
  it("still refuses a wrong recipient first (the verifier really runs)", () => {
    expect(check({ recipient: routes.router })).toMatch(/recipient/);
  });
});
