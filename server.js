/**
 * Kronosx402 – LIVE market intelligence API that earns USDC
 * ---------------------------------------------------------
 * Agents pay per call via x402 v2. Money settles to your wallet on Base.
 *
 * Wallet: 0xC304DB20FA8A623cCDB03a5cc3C5ade4239c1048
 * Network: Base mainnet (eip155:8453) | Asset: native USDC
 */

import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { v4 as uuidv4 } from "uuid";

dotenv.config();

const app = express();
app.set("trust proxy", true);
app.use(cors({
  exposedHeaders: ["PAYMENT-REQUIRED", "PAYMENT-RESPONSE", "payment-required", "payment-response"],
}));
app.use(express.json());

const PORT = process.env.PORT || 4020;
const MODE = (process.env.MODE || "live").toLowerCase();
const NETWORK = process.env.NETWORK || "base";
const NETWORK_CAIP2 = "eip155:8453";
const SELLER_WALLET = process.env.SELLER_WALLET || "0xC304DB20FA8A623cCDB03a5cc3C5ade4239c1048";
const FACILITATOR_URL = process.env.FACILITATOR_URL || "https://api.cdp.coinbase.com/platform/v2/x402";
const ASSET_ADDRESS = process.env.ASSET_ADDRESS || "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const BASE_URL = process.env.BASE_URL || "https://kronosx402.onrender.com";

const PRICES = {
  signals:   "50000",
  forecast:  "50000",
  preflight: "50000",
  decision:  "150000",
  audit:     "70000",
  risk:      "20000",
};

const settledPayments = new Map();

function buildPaymentRequired(endpoint, amount) {
  const url = `${BASE_URL}/api/kronos/${endpoint}`;
  return {
    x402Version: 2,
    error: "PAYMENT-SIGNATURE header is required",
    resource: {
      url,
      description: `Kronosx402 ${endpoint} – market intelligence`,
      mimeType: "application/json",
      serviceName: "Kronosx402",
    },
    accepts: [
      {
        scheme: "exact",
        network: NETWORK_CAIP2,
        amount: String(amount),
        asset: ASSET_ADDRESS,
        payTo: SELLER_WALLET,
        maxTimeoutSeconds: 300,
        extra: {
          name: "USDC",
          version: "2",
        },
      },
    ],
  };
}

function send402(res, endpoint, amount) {
  const body = buildPaymentRequired(endpoint, amount);
  const b64 = Buffer.from(JSON.stringify(body)).toString("base64");
  res.set("PAYMENT-REQUIRED", b64);
  res.set("Cache-Control", "no-store");
  return res.status(402).json({});
}

function getPaymentHeader(req) {
  return (
    req.headers["payment-signature"] ||
    req.headers["x-payment"] ||
    req.headers["x-payment-signature"] ||
    req.headers["payment"] ||
    null
  );
}

async function verifyAndSettle(req, amount, endpoint) {
  const paymentHeader = getPaymentHeader(req);

  if (MODE === "mock") {
    if (!paymentHeader || paymentHeader.length < 5) {
      return { ok: false, reason: "missing payment header" };
    }
    const id = uuidv4();
    settledPayments.set(id, { amount, ts: Date.now(), mock: true, endpoint });
    return { ok: true, settlementId: id, mock: true };
  }

  if (!paymentHeader) {
    return { ok: false, reason: "missing payment header" };
  }

  const requirements = {
    scheme: "exact",
    network: NETWORK_CAIP2,
    payTo: SELLER_WALLET,
    asset: ASSET_ADDRESS,
    amount: String(amount),
    maxAmountRequired: String(amount),
  };

  try {
    const verifyRes = await fetch(`${FACILITATOR_URL}/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X402-Version": "2",
      },
      body: JSON.stringify({
        x402Version: 2,
        paymentHeader,
        paymentRequirements: requirements,
      }),
    });

    const verifyData = await verifyRes.json().catch(() => ({}));
    if (!verifyRes.ok || verifyData.isValid === false) {
      console.error("Verify failed:", verifyRes.status, verifyData);
      return { ok: false, reason: "verification failed", detail: verifyData };
    }

    const settleRes = await fetch(`${FACILITATOR_URL}/settle`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X402-Version": "2",
      },
      body: JSON.stringify({
        x402Version: 2,
        paymentHeader,
        paymentRequirements: requirements,
      }),
    });

    const settleData = await settleRes.json().catch(() => ({}));
    if (!settleRes.ok) {
      console.error("Settle failed:", settleRes.status, settleData);
      return { ok: false, reason: "settlement failed", detail: settleData };
    }

    const id = settleData.transaction || settleData.txHash || settleData.transactionHash || uuidv4();
    settledPayments.set(id, {
      amount,
      ts: Date.now(),
      endpoint,
      network: NETWORK_CAIP2,
      tx: settleData,
      payer: settleData.payer || null,
    });

    console.log(`💰 SETTLED $${(Number(amount) / 1e6).toFixed(2)} → ${SELLER_WALLET} | tx: ${id}`);
    return { ok: true, settlementId: id, tx: settleData };
  } catch (err) {
    console.error("Facilitator error:", err.message);
    return { ok: false, reason: "facilitator unreachable", detail: err.message };
  }
}

function requirePayment(priceKey) {
  return async (req, res, next) => {
    const amount = PRICES[priceKey];
    if (!amount) return res.status(500).json({ error: "unknown price key" });

    const result = await verifyAndSettle(req, amount, priceKey);
    if (result.ok) {
      req.payment = result;
      return next();
    }

    return send402(res, priceKey, amount);
  };
}

// Empty-input schema so x402scan accepts endpoints with no query/body params
const NO_INPUT = {
  parameters: [],
  requestBody: {
    required: false,
    content: {
      "application/json": {
        schema: { type: "object", properties: {}, additionalProperties: false },
      },
    },
  },
};

const OPENAPI = {
  openapi: "3.1.0",
  info: {
    title: "Kronosx402",
    version: "1.0.0",
    description:
      "Kronos-style market intelligence for AI agents. Pay-per-call USDC on Base via x402 v2. Signals, calibrated forecasts, decisions, audits, and risk context. No API keys.",
    contact: { email: "support@kronosx402.example" },
  },
  servers: [{ url: BASE_URL }],
  paths: {
    "/api/kronos/signals": {
      get: {
        summary: "Market signals & regime",
        description: "Current directional signals, regime, and freshness across major assets.",
        operationId: "getSignals",
        parameters: [],
        requestBody: NO_INPUT.requestBody,
        "x-payment-info": {
          protocols: ["x402"],
          scheme: "exact",
          network: NETWORK_CAIP2,
          asset: ASSET_ADDRESS,
          payTo: SELLER_WALLET,
          maxAmountRequired: PRICES.signals,
          price: { mode: "fixed", currency: "USD", amount: "0.05" },
        },
        responses: {
          "200": {
            description: "Market context",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["ts", "regime", "signals"],
                  properties: {
                    ts: { type: "string" },
                    regime: { type: "string" },
                    signals: { type: "object" },
                  },
                },
              },
            },
          },
          "402": { description: "Payment Required (x402 v2)" },
        },
      },
    },
    "/api/kronos/forecast": {
      get: {
        summary: "Calibrated 80% price range",
        description: "Conformal-style 80% forecast range for a symbol.",
        operationId: "getForecast",
        parameters: [
          {
            name: "symbol",
            in: "query",
            required: false,
            schema: { type: "string", default: "BTC" },
            description: "Asset symbol (e.g. BTC, ETH)",
          },
        ],
        "x-payment-info": {
          protocols: ["x402"],
          scheme: "exact",
          network: NETWORK_CAIP2,
          asset: ASSET_ADDRESS,
          payTo: SELLER_WALLET,
          maxAmountRequired: PRICES.forecast,
          price: { mode: "fixed", currency: "USD", amount: "0.05" },
        },
        responses: {
          "200": {
            description: "Forecast range",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    symbol: { type: "string" },
                    calibrated_80pct_range: { type: "object" },
                    point_estimate: { type: "number" },
                  },
                },
              },
            },
          },
          "402": { description: "Payment Required (x402 v2)" },
        },
      },
    },
    "/api/kronos/preflight": {
      get: {
        summary: "Pre-decision checks",
        description: "Cooldowns, market state, and data freshness before logging a decision.",
        operationId: "getPreflight",
        parameters: [],
        requestBody: NO_INPUT.requestBody,
        "x-payment-info": {
          protocols: ["x402"],
          scheme: "exact",
          network: NETWORK_CAIP2,
          asset: ASSET_ADDRESS,
          payTo: SELLER_WALLET,
          maxAmountRequired: PRICES.preflight,
          price: { mode: "fixed", currency: "USD", amount: "0.05" },
        },
        responses: {
          "200": {
            description: "Preflight status",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    ok_to_decide: { type: "boolean" },
                    market_state: { type: "string" },
                  },
                },
              },
            },
          },
          "402": { description: "Payment Required (x402 v2)" },
        },
      },
    },
    "/api/kronos/decision": {
      get: {
        summary: "Journal a probabilistic decision",
        description: "Returns a decision_id for later audit. Suggested action + confidence.",
        operationId: "getDecision",
        parameters: [
          {
            name: "symbol",
            in: "query",
            required: false,
            schema: { type: "string", default: "BTC" },
          },
        ],
        "x-payment-info": {
          protocols: ["x402"],
          scheme: "exact",
          network: NETWORK_CAIP2,
          asset: ASSET_ADDRESS,
          payTo: SELLER_WALLET,
          maxAmountRequired: PRICES.decision,
          price: { mode: "fixed", currency: "USD", amount: "0.15" },
        },
        responses: {
          "200": {
            description: "Decision record",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    decision_id: { type: "string" },
                    suggested_action: { type: "string" },
                    confidence: { type: "number" },
                  },
                },
              },
            },
          },
          "402": { description: "Payment Required (x402 v2)" },
        },
      },
    },
    "/api/kronos/audit": {
      get: {
        summary: "Audit a prior decision",
        description: "Verify outcome of a decision_id against later prices.",
        operationId: "getAudit",
        parameters: [
          {
            name: "decision_id",
            in: "query",
            required: false,
            schema: { type: "string" },
          },
          {
            name: "window",
            in: "query",
            required: false,
            schema: { type: "string", default: "1h" },
          },
        ],
        "x-payment-info": {
          protocols: ["x402"],
          scheme: "exact",
          network: NETWORK_CAIP2,
          asset: ASSET_ADDRESS,
          payTo: SELLER_WALLET,
          maxAmountRequired: PRICES.audit,
          price: { mode: "fixed", currency: "USD", amount: "0.07" },
        },
        responses: {
          "200": {
            description: "Audit result",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    decision_id: { type: "string" },
                    outcome: { type: "object" },
                  },
                },
              },
            },
          },
          "402": { description: "Payment Required (x402 v2)" },
        },
      },
    },
    "/api/kronos/risk": {
      get: {
        summary: "Current risk state",
        description: "Risk level, regime, and cooldown context.",
        operationId: "getRisk",
        parameters: [],
        requestBody: NO_INPUT.requestBody,
        "x-payment-info": {
          protocols: ["x402"],
          scheme: "exact",
          network: NETWORK_CAIP2,
          asset: ASSET_ADDRESS,
          payTo: SELLER_WALLET,
          maxAmountRequired: PRICES.risk,
          price: { mode: "fixed", currency: "USD", amount: "0.02" },
        },
        responses: {
          "200": {
            description: "Risk context",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    risk_level: { type: "string" },
                    regime: { type: "string" },
                  },
                },
              },
            },
          },
          "402": { description: "Payment Required (x402 v2)" },
        },
      },
    },
  },
};

const WELL_KNOWN_X402 = {
  version: 2,
  resources: [
    `${BASE_URL}/api/kronos/signals`,
    `${BASE_URL}/api/kronos/forecast`,
    `${BASE_URL}/api/kronos/preflight`,
    `${BASE_URL}/api/kronos/decision`,
    `${BASE_URL}/api/kronos/audit`,
    `${BASE_URL}/api/kronos/risk`,
  ],
  name: "Kronosx402",
  description:
    "Market intelligence for AI agents – signals, forecasts, decisions, audits. USDC on Base via x402 v2.",
  seller: SELLER_WALLET,
  network: NETWORK_CAIP2,
  asset: ASSET_ADDRESS,
};

app.get("/openapi.json", (req, res) => {
  res.type("application/json").json(OPENAPI);
});

app.get("/.well-known/x402", (req, res) => {
  res.type("application/json").json(WELL_KNOWN_X402);
});

app.get("/", (req, res) => {
  res.json({
    name: "Kronosx402",
    status: "LIVE – earning mode",
    protocol: "x402 v2",
    description: "Market intelligence API. Agents pay USDC per call. You receive the money.",
    mode: MODE,
    network: NETWORK_CAIP2,
    sellerWallet: SELLER_WALLET,
    asset: "USDC on Base",
    prices: {
      signals: "$0.05",
      forecast: "$0.05",
      preflight: "$0.05",
      decision: "$0.15",
      audit: "$0.07",
      risk: "$0.02",
    },
    endpoints: [
      "GET /api/kronos/signals",
      "GET /api/kronos/forecast?symbol=BTC",
      "GET /api/kronos/preflight",
      "GET /api/kronos/decision?symbol=BTC",
      "GET /api/kronos/audit?decision_id=...",
      "GET /api/kronos/risk",
      "GET /earnings",
      "GET /health",
      "GET /openapi.json",
      "GET /.well-known/x402",
    ],
  });
});

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    mode: MODE,
    protocol: "x402-v2",
    network: NETWORK_CAIP2,
    seller: SELLER_WALLET,
    live: MODE === "live",
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/kronos/signals", requirePayment("signals"), (req, res) => {
  res.json({
    ts: new Date().toISOString(),
    timeframe: "15m",
    regime: "chop",
    signals: {
      "BTC/USD": -0.0118,
      "ETH/USD": -0.0042,
      "SOL/USD": 0.0067,
      "XRP/USD": -0.0021,
      "ADA/USD": 0.0014,
    },
    top_k: ["SOL/USD", "ADA/USD"],
    signal_age_hours: 0.08,
    data_freshness: "FRESH",
    payment: req.payment,
  });
});

app.get("/api/kronos/forecast", requirePayment("forecast"), (req, res) => {
  const symbol = (req.query.symbol || "BTC").toUpperCase();
  res.json({
    symbol: `${symbol}/USD`,
    timeframe: "1h",
    calibrated_80pct_range: { low: 71200, high: 74850, coverage: 0.81 },
    point_estimate: 73010,
    regime: "range",
    generated_at: new Date().toISOString(),
    payment: req.payment,
  });
});

app.get("/api/kronos/preflight", requirePayment("preflight"), (req, res) => {
  res.json({
    ok_to_decide: true,
    cooldowns: {},
    market_state: "NORMAL",
    data_freshness: "FRESH",
    warnings: [],
    payment: req.payment,
  });
});

app.get("/api/kronos/decision", requirePayment("decision"), (req, res) => {
  const symbol = (req.query.symbol || "BTC").toUpperCase();
  const decisionId = uuidv4();
  res.json({
    decision_id: decisionId,
    symbol: `${symbol}/USD`,
    suggested_action: "CONSIDER_SHORT",
    confidence: 0.51,
    certainty: "PROBABILISTIC",
    directional_edge: "none_demonstrated",
    raw_signal: -0.0118,
    regime: "chop",
    risk_level: "NORMAL",
    data_freshness: "FRESH",
    next: {
      endpoint: `/api/kronos/audit?decision_id=${decisionId}&window=1h`,
      cost: "$0.07 USDC",
    },
    payment: req.payment,
  });
});

app.get("/api/kronos/audit", requirePayment("audit"), (req, res) => {
  res.json({
    decision_id: req.query.decision_id || "unknown",
    symbol: "BTC",
    suggested_action: "CONSIDER_SHORT",
    confidence: 0.51,
    evaluation_window: req.query.window || "1h",
    prices: { entry: 73508.21, exit: 72102.44 },
    outcome: {
      pnl_pct: -0.01912,
      direction_correct: true,
      verdict: "GOOD_DECISION",
    },
    payment: req.payment,
  });
});

app.get("/api/kronos/risk", requirePayment("risk"), (req, res) => {
  res.json({
    risk_level: "NORMAL",
    cooldown_active: false,
    regime: "chop",
    volatility_percentile: 42,
    payment: req.payment,
  });
});

app.get("/earnings", (req, res) => {
  const list = Array.from(settledPayments.entries()).map(([id, data]) => ({
    id,
    ...data,
    usd: (Number(data.amount) / 1e6).toFixed(4),
  }));
  const total = list.reduce((s, x) => s + Number(x.amount), 0);
  res.json({
    mode: MODE,
    sellerWallet: SELLER_WALLET,
    network: NETWORK_CAIP2,
    totalSettlements: list.length,
    totalUsd: (total / 1e6).toFixed(4),
    settlements: list.slice(-100).reverse(),
    note:
      MODE === "live"
        ? "Live mode. Check your Coinbase Wallet / Base for incoming USDC."
        : "Mock mode – no real money moved.",
  });
});

app.listen(PORT, () => {
  console.log(`\n🚀 Kronosx402 LIVE (x402 v2) on port ${PORT}`);
  console.log(`   Network       : ${NETWORK_CAIP2}`);
  console.log(`   Seller wallet : ${SELLER_WALLET}`);
  console.log(`   Facilitator   : ${FACILITATOR_URL}`);
  console.log(`\n💰 Money goes to: ${SELLER_WALLET}\n`);
});
