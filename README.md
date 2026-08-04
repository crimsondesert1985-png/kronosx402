# Kronosx402

**Live x402 v2 market-intelligence API for AI agents.**  
Agents pay USDC per call on Base. No API keys.

**Live:** https://kronosx402.onrender.com  
**Seller wallet:** `0xC304DB20FA8A623cCDB03a5cc3C5ade4239c1048` (Base / USDC)

---

## Endpoints

| Endpoint | Price | Description |
|----------|-------|-------------|
| `GET /api/kronos/signals` | $0.05 | Market signals & regime |
| `GET /api/kronos/forecast?symbol=BTC` | $0.05 | Calibrated 80% price range |
| `GET /api/kronos/preflight` | $0.05 | Pre-decision checks |
| `GET /api/kronos/decision?symbol=BTC` | $0.15 | Probabilistic decision + audit id |
| `GET /api/kronos/audit` | $0.07 | Audit a prior decision |
| `GET /api/kronos/risk` | $0.02 | Risk & regime context |

## Discovery

- OpenAPI: https://kronosx402.onrender.com/openapi.json
- Well-known: https://kronosx402.onrender.com/.well-known/x402
- Listed on [x402scan](https://www.x402scan.com) and [402index](https://402index.io)

## Protocol

- x402 **v2** (`PAYMENT-REQUIRED` header)
- Network: `eip155:8453` (Base)
- Asset: native USDC (`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`)
- Facilitator: Coinbase CDP

## Earnings

https://kronosx402.onrender.com/earnings  
https://basescan.org/address/0xC304DB20FA8A623cCDB03a5cc3C5ade4239c1048

## Quick test

```bash
curl -i https://kronosx402.onrender.com/api/kronos/signals
# → HTTP 402 + PAYMENT-REQUIRED header
```
