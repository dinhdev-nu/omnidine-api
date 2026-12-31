<p align="right">
  <a href="README.md">Tiếng Việt</a> · <strong>English</strong>
</p>

<p align="center">
  <img src="assets/readme/banner.png" width="1000" alt="OmniDine API connects QR and POS orders to payments and sales reports.">
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/wordmark-dark.png">
    <img src="assets/readme/wordmark.png" width="202" alt="OmniDine">
  </picture>
</p>

<h1 align="center">OmniDine API</h1>

<p align="center">
  Backend for OmniDine, a platform for managing multiple restaurants.<br>
  Handles orders, payments, access control and sales reports for each restaurant.
</p>

<p align="center">
  <a href="#start">Quick start</a> ·
  <a href="src/infrastructure/http/openapi.yaml">OpenAPI</a> ·
  <a href="https://github.com/dinhdev-nu/omnidine-web-v2">OmniDine Web</a> ·
  <a href="docs/README.md">Developer guide (VI)</a>
</p>

<p align="center">
  <img src="assets/readme/badges/nestjs.svg" alt="NestJS 11.1.5">
  <img src="assets/readme/badges/mongodb.svg" alt="MongoDB 8.0.17">
  <img src="assets/readme/badges/redis.svg" alt="Redis 7.4.7">
  <a href="https://github.com/dinhdev-nu/omnidine-api/actions/workflows/ci.yml"><img src="assets/readme/badges/ci.svg" alt="CI · GitHub Actions"></a>
  <a href="https://github.com/dinhdev-nu/omnidine-api/releases/tag/v3.0.0"><img src="assets/readme/badges/release.svg" alt="OmniDine API v3.0.0"></a>
</p>

<a name="demo"></a>

## <img src="assets/readme/sections/demo.gif" width="64" height="64" align="absmiddle" alt=""> API demo

<p align="center">
  <a href="assets/readme/omnidine-api-demo.mp4"><img src="assets/readme/demo.png" width="760" alt="Watch the demo of OmniDine API"></a>
</p>

The 22-second recording shows two requests in Swagger UI. First, check MongoDB and Redis readiness. Then fetch the menu for the sample restaurant `demo-a1`. Both requests return HTTP 200.

<a name="architecture"></a>

## <img src="assets/readme/sections/architecture.gif" width="64" height="64" align="absmiddle" alt=""> System architecture

OmniDine API is a **modular monolith** with all business modules running in one NestJS application.

<p align="center">
  <img src="assets/readme/architecture.png" width="1000" alt="OmniDine Web calls OmniDine API. MongoDB stores application data. Redis supports rate limiting and the email queue.">
</p>

<details>
<summary><strong>How orders work</strong></summary>

- **Ordering.** Guests scan a table QR code or staff enter an order at the POS. The API checks the restaurant, table availability, menu items and current prices.
- **Service.** Staff accept requests, add items and update each dish through service. Access checks use the staff member's role at the selected restaurant.
- **Checkout.** Once all items are served, staff collect cash or confirm a bank transfer. A single MongoDB transaction records the payment, saves the receipt, closes the order and releases the table.
- **Reporting.** Owners can review daily cash and bank transfer totals for up to 31 days per restaurant.

</details>

<a name="start"></a>

## <img src="assets/readme/sections/start.gif" width="64" height="64" align="absmiddle" alt=""> Quick start

Use Node.js **22.20.0**, pnpm **10.10.0** and Docker Compose with Linux containers. Run these commands in PowerShell.

```powershell
git clone https://github.com/dinhdev-nu/omnidine-api.git OmniDine-API-NestJS
cd OmniDine-API-NestJS
pnpm install --frozen-lockfile
pnpm env:setup
pnpm env:up
pnpm env:init
pnpm start:dev
```

Open [Swagger UI](http://localhost:3000/api-docs) to try the API. Mailpit collects verification emails at `http://127.0.0.1:18025`. Cloudinary uploads are disabled by default.

Subsequent starts only require `pnpm env:up` and `pnpm start:dev`. Use `pnpm env:stop` to stop the services and keep the data.

<a name="api"></a>

## <img src="assets/readme/sections/api.gif" width="64" height="64" align="absmiddle" alt=""> First request

Open a second terminal. Both commands work with an empty database.

```powershell
$api = 'http://localhost:3000'
(Invoke-RestMethod "$api/health/ready").status
(Invoke-RestMethod "$api/api-docs-json").info.version
```

Expect `ok` and `3.0.0` for release v3.0.0. If readiness returns HTTP 503, run `pnpm env:check` from the repository root.

<details>
<summary><strong>Fetch the menu shown in the recording</strong></summary>

Follow the developer guide to seed the sample data, restart the API and run this command.

```powershell
Invoke-RestMethod 'http://localhost:3000/public/restaurants/demo-a1/menu'
```

You can replace `demo-a1` with the slug of a restaurant that has published its menu.

</details>

<a name="tests"></a>

## <img src="assets/readme/sections/tests.gif" width="64" height="64" align="absmiddle" alt=""> Testing

```powershell
pnpm test:unit
pnpm build
pnpm verify:build
pnpm validate:openapi
```

CI also checks formatting, types, integration tests and HTTP journeys. The test suites use separate MongoDB, Redis and Mailpit services.
