# Product

<!-- impeccable:product-schema 1 -->

## Platform
web

## Stack
static HTML, CSS, and JavaScript

## Users
Structured products structurers researching eligible underlyings for a target payoff and economics.

## Product Purpose
Underlying Lab helps a structurer define an indicative single stock Athena autocall, screen candidate underlyings against investment constraints, compare modeled economics and risk, and produce a shortlist with transparent assumptions.

## Positioning
The workflow starts from the intended product and target economics, then searches for underlyings that could make them feasible. Quantitative calculations and rankings come from the deterministic engine; any AI explanation must be grounded in those results.

## Operating Context
The first prototype is a web research workspace for configuring one Athena autocall, screening a synthetic universe, reviewing ranked candidates, comparing alternatives, and exporting a shortlist.

## Capabilities and Constraints
- MVP scope: single stock Athena autocall only.
- Pricing is indicative and based on simplified, explicit assumptions; it is not a market quote or executable price.
- All prototype market data and modeled results are synthetic demonstration data.
- Product settings include target coupon, maturity, observation frequency, autocall barrier, and coupon barrier.
- Screening constraints include region, sector, minimum market capitalization, liquidity, volatility, and exclusions.
- Keep product calculations deterministic and separate from any explanatory AI layer.
- Future decisions: live market data, production pricing methodology, and backend/API architecture.

## Evidence on Hand
The user-provided product brief defines the product concept, MVP workflow, and indicative pricing caveats. The project PDF describes a finance vibathon focused on a demoable, trustworthy finance tool. No market data, executable pricing model, or existing application code is present.

## Product Principles
- Start from the structuring intent and target economics.
- Make assumptions and data quality visible beside results.
- Rank candidates across economics, risk, and investability.
- Keep quantitative outputs traceable and explanations grounded in them.
- Label all synthetic values clearly.
