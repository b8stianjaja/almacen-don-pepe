import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const TEST_DIR = fileURLToPath(new URL('.', import.meta.url));
const SERVER_ENTRY = resolve(TEST_DIR, '../src/server.js');

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

async function waitForRuntimeState(runtimePath, serverProcess, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (serverProcess.exitCode !== null) {
      throw new Error(
        `Test server exited prematurely with code ${serverProcess.exitCode}`
      );
    }
    if (existsSync(runtimePath)) {
      try {
        const parsed = JSON.parse(readFileSync(runtimePath, 'utf8'));
        if (
          parsed &&
          typeof parsed.port === 'number' &&
          parsed.port > 0 &&
          typeof parsed.shutdownToken === 'string' &&
          parsed.shutdownToken.length > 0
        ) {
          return parsed;
        }
      } catch {
        // File might still be flushing; retry briefly.
      }
    }
    await sleep(50);
  }
  throw new Error('Timed out waiting for test server runtime state file.');
}

async function apiJson(baseUrl, path, options = {}) {
  const { method = 'GET', body, headers = {} } = options;
  const reqHeaders = { Accept: 'application/json', ...headers };
  let serialized;
  if (body !== undefined) {
    reqHeaders['Content-Type'] = 'application/json';
    serialized = JSON.stringify(body);
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: reqHeaders,
    body: serialized,
  });

  const text = await response.text();
  let json = null;
  if (text.trim() !== '') {
    json = JSON.parse(text);
  }
  return { status: response.status, json, headers: response.headers };
}

describe('HTTP API end-to-end regression suite', () => {
  let tempDataDir;
  let runtimePath;
  let serverProc;
  let baseUrl;
  let shutdownToken;
  let serverLogs = '';
  let operatorId;
  let unitProduct;
  let weightedProduct;
  let neighbor;

  before(async () => {
    tempDataDir = mkdtempSync(join(tmpdir(), 'almacen-api-test-'));
    runtimePath = join(tempDataDir, 'server-runtime.json');

    serverProc = spawn(process.execPath, [SERVER_ENTRY], {
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: '0',
        ALMACEN_DATA_DIR: tempDataDir,
        SEED_SAMPLE_DATA: 'false',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    serverProc.stdout.on('data', (chunk) => {
      serverLogs += chunk.toString('utf8');
    });
    serverProc.stderr.on('data', (chunk) => {
      serverLogs += chunk.toString('utf8');
    });

    const runtime = await waitForRuntimeState(runtimePath, serverProc);
    baseUrl = `http://${runtime.host}:${runtime.port}`;
    shutdownToken = runtime.shutdownToken;
  });

  after(async () => {
    if (serverProc && serverProc.exitCode === null) {
      serverProc.kill('SIGTERM');
      await new Promise((resolveExit) => {
        serverProc.once('exit', resolveExit);
        setTimeout(() => {
          if (serverProc.exitCode === null) {
            serverProc.kill('SIGKILL');
          }
          resolveExit();
        }, 3000);
      });
    }
    if (tempDataDir) {
      rmSync(tempDataDir, { recursive: true, force: true });
    }
  });

  it('serves /api/health with WAL mode and verifies default Admin PIN', async () => {
    const health = await apiJson(baseUrl, '/api/health');
    assert.equal(health.status, 200, serverLogs);
    assert.equal(health.json.status, 'ok');
    assert.equal(health.json.database.connected, true);
    assert.equal(health.json.database.journalMode, 'wal');
    assert.equal(health.json.database.foreignKeys, true);

    const opsRes = await apiJson(baseUrl, '/api/operators');
    assert.equal(opsRes.status, 200);
    assert.equal(opsRes.json.operators.length, 1);
    operatorId = opsRes.json.operators[0].id;

    const badPin = await apiJson(baseUrl, '/api/operators/verify-pin', {
      method: 'POST',
      body: { operatorId, pin: '9999' },
    });
    assert.equal(badPin.status, 401);

    const goodPin = await apiJson(baseUrl, '/api/operators/verify-pin', {
      method: 'POST',
      body: { operatorId, pin: '0000' },
    });
    assert.equal(goodPin.status, 200);
    assert.equal(goodPin.json.operator.id, operatorId);

    // Runtime store configuration & editable settings
    const cfgRes = await apiJson(baseUrl, '/api/config');
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgRes.json.config.store.name, 'Almacén Don Pepe');
    assert.equal(cfgRes.json.config.thresholds.lowStockUnit, 5);
    assert.equal(cfgRes.json.config.thresholds.lowStockGrams, 2000);
    assert.equal(cfgRes.json.config.limits.maxCustomerNameLength, 120);
    assert.equal(cfgRes.json.config.limits.maxCustomerNoteLength, 200);
    assert.equal(cfgRes.json.config.limits.maxCustomerPhoneLength, 40);
    assert.equal(cfgRes.json.config.limits.maxLedgerNoteLength, 240);
    assert.equal(cfgRes.json.config.limits.maxFiadoSummaryTemplateLength, 300);
    assert.equal(cfgRes.json.config.limits.maxFiadoPaymentPresets, 10);
    assert.deepEqual(cfgRes.json.config.presets.paymentPresets, [
      1000, 2000, 5000, 10000, 20000,
    ]);
    assert.equal(
      cfgRes.json.config.fiado.summaryTemplate,
      'Hola {nombre}, le saludamos de {almacen}. {saldo}'
    );

    const badSettings = await apiJson(baseUrl, '/api/settings', {
      method: 'PATCH',
      body: { operatorId, lowStockUnit: 0 },
    });
    assert.equal(badSettings.status, 400);

    const dupPresetsSettings = await apiJson(baseUrl, '/api/settings', {
      method: 'PATCH',
      body: { operatorId, fiadoPaymentPresets: [2000, 2000] },
    });
    assert.equal(dupPresetsSettings.status, 400);

    const emptyPresetsSettings = await apiJson(baseUrl, '/api/settings', {
      method: 'PATCH',
      body: { operatorId, fiadoPaymentPresets: [] },
    });
    assert.equal(emptyPresetsSettings.status, 400);

    const emptyTemplateSettings = await apiJson(baseUrl, '/api/settings', {
      method: 'PATCH',
      body: { operatorId, fiadoSummaryTemplate: '   ' },
    });
    assert.equal(emptyTemplateSettings.status, 400);

    const updatedSettings = await apiJson(baseUrl, '/api/settings', {
      method: 'PATCH',
      body: {
        operatorId,
        storeName: 'Almacén Don Pepe Central',
        storeSubtitle: 'Barrio y Feria',
        lowStockUnit: 8,
        lowStockGrams: 2500,
        fiadoPaymentPresets: [10000, 1500, 5000],
        fiadoSummaryTemplate: 'Estimado {nombre} ({almacen}): {saldo}',
      },
    });
    assert.equal(updatedSettings.status, 200);
    assert.equal(
      updatedSettings.json.config.store.name,
      'Almacén Don Pepe Central'
    );
    assert.equal(updatedSettings.json.config.thresholds.lowStockUnit, 8);
    assert.equal(updatedSettings.json.config.thresholds.lowStockGrams, 2500);
    assert.deepEqual(updatedSettings.json.config.presets.paymentPresets, [
      1500, 5000, 10000,
    ]);
    assert.equal(
      updatedSettings.json.config.fiado.summaryTemplate,
      'Estimado {nombre} ({almacen}): {saldo}'
    );
    assert.equal(updatedSettings.json.config.updatedByOperatorName, 'Admin');

    const reloadedCfgRes = await apiJson(baseUrl, '/api/config');
    assert.equal(reloadedCfgRes.status, 200);
    assert.deepEqual(reloadedCfgRes.json.config.presets.paymentPresets, [
      1500, 5000, 10000,
    ]);
    assert.equal(
      reloadedCfgRes.json.config.fiado.summaryTemplate,
      'Estimado {nombre} ({almacen}): {saldo}'
    );
  });

  it('creates catalog products and neighbor, then runs cash, fiado, and over-limit checkout flows', async () => {
    const p1 = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Bebida Cola 1.5L',
        barcode: '7801610001234',
        category: 'bebidas',
        pricingMode: 'unit',
        salePriceClp: 1800,
        costClp: 1200,
        minStockAmount: 6,
        supplierName: 'Coca-Cola',
        defaultPackSize: 6,
        quickAccess: true,
        active: true,
        operatorId,
      },
    });
    assert.equal(p1.status, 201);
    unitProduct = p1.json.product;
    assert.equal(unitProduct.imageUrl, null);

    // Quick-access toggle endpoint
    const toggledOff = await apiJson(
      baseUrl,
      `/api/products/${unitProduct.id}/quick-access`,
      {
        method: 'PATCH',
        body: { quickAccess: false, operatorId },
      }
    );
    assert.equal(toggledOff.status, 200);
    assert.equal(toggledOff.json.product.quickAccess, false);

    const toggledOn = await apiJson(
      baseUrl,
      `/api/products/${unitProduct.id}/quick-access`,
      {
        method: 'PATCH',
        body: { quickAccess: true, operatorId },
      }
    );
    assert.equal(toggledOn.status, 200);
    assert.equal(toggledOn.json.product.quickAccess, true);

    // Product local image upload (valid 1x1 PNG), serve, reject fake signature, block traversal, and delete
    const validPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const fakeImageDataUrl = `data:image/png;base64,${Buffer.from('not-a-real-png-file').toString('base64')}`;

    const rejectedFake = await apiJson(
      baseUrl,
      `/api/products/${unitProduct.id}/image`,
      {
        method: 'POST',
        body: { operatorId, imageDataUrl: fakeImageDataUrl },
      }
    );
    assert.equal(rejectedFake.status, 400);

    const uploadedImg = await apiJson(
      baseUrl,
      `/api/products/${unitProduct.id}/image`,
      {
        method: 'POST',
        body: { operatorId, imageDataUrl: validPngDataUrl },
      }
    );
    assert.equal(uploadedImg.status, 200);
    assert.match(
      uploadedImg.json.product.imageUrl,
      /^\/api\/product-images\/prod-\d+-[a-f0-9]{16}\.png$/
    );

    const servedImg = await fetch(`${baseUrl}${uploadedImg.json.product.imageUrl}`);
    assert.equal(servedImg.status, 200);
    assert.equal(servedImg.headers.get('content-type'), 'image/png');
    const servedBytes = new Uint8Array(await servedImg.arrayBuffer());
    assert.equal(servedBytes[0], 0x89);
    assert.equal(servedBytes[1], 0x50);

    const traversalImg = await fetch(`${baseUrl}/api/product-images/..%2Fstore.db`);
    assert.equal(traversalImg.status, 400);

    const removedImg = await apiJson(
      baseUrl,
      `/api/products/${unitProduct.id}/image`,
      {
        method: 'DELETE',
        body: { operatorId },
      }
    );
    assert.equal(removedImg.status, 200);
    assert.equal(removedImg.json.product.imageUrl, null);

    const p2 = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Tomates',
        barcode: null,
        category: 'verduras',
        pricingMode: 'weight_g',
        salePriceClp: 2000,
        costClp: 1100,
        minStockAmount: 2000,
        supplierName: 'Feria',
        defaultPackSize: null,
        quickAccess: true,
        active: true,
        operatorId,
      },
    });
    assert.equal(p2.status, 201);
    weightedProduct = p2.json.product;

    const custNoOp = await apiJson(baseUrl, '/api/fiado/customers', {
      method: 'POST',
      body: {
        name: 'Sin Operador',
        active: true,
      },
    });
    assert.equal(custNoOp.status, 400);

    const cust = await apiJson(baseUrl, '/api/fiado/customers', {
      method: 'POST',
      body: {
        operatorId,
        name: 'Don Pedro',
        nicknameOrNote: 'Casa azul',
        phone: '+56 9 1111 2222',
        creditLimitClp: 4000,
        active: true,
      },
    });
    assert.equal(cust.status, 201);
    neighbor = cust.json.customer;

    // 1. Multi-item CASH checkout (2 units + 500 g tomatoes + $500 misc)
    const cashCheckout = await apiJson(baseUrl, '/api/sales/checkout', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'cash',
        items: [
          { productId: unitProduct.id, quantity: 2 },
          { productId: weightedProduct.id, grams: 500 },
          { isMisc: true, amountClp: 500, miscDescription: 'Dulces' },
        ],
      },
    });
    assert.equal(cashCheckout.status, 201);
    assert.equal(cashCheckout.json.itemCount, 3);
    assert.equal(cashCheckout.json.totalClp, 2 * 1800 + 1000 + 500);
    assert.equal(cashCheckout.json.fiadoEntry, null);

    const stockById = new Map(
      cashCheckout.json.updatedProductStocks.map((s) => [s.productId, s.stockAmount])
    );
    assert.equal(stockById.get(unitProduct.id), -2);
    assert.equal(stockById.get(weightedProduct.id), -500);

    // 2. Multi-item FIADO checkout within soft limit ($3.600 <= $4.000)
    const fiadoOk = await apiJson(baseUrl, '/api/sales/checkout', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'fiado',
        customerId: neighbor.id,
        items: [{ productId: unitProduct.id, quantity: 2 }],
      },
    });
    assert.equal(fiadoOk.status, 201);
    assert.equal(fiadoOk.json.totalClp, 3600);
    assert.equal(fiadoOk.json.customer.currentBalanceClp, 3600);
    assert.equal(fiadoOk.json.fiadoEntry.amountClp, 3600);

    // 3. FIADO checkout over soft limit without confirmOverLimit -> 409 OVER_CREDIT_LIMIT
    const fiadoBlocked = await apiJson(baseUrl, '/api/sales/checkout', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'fiado',
        customerId: neighbor.id,
        confirmOverLimit: false,
        items: [{ productId: unitProduct.id, quantity: 1 }],
      },
    });
    assert.equal(fiadoBlocked.status, 409);
    assert.equal(fiadoBlocked.json.code, 'OVER_CREDIT_LIMIT');
    assert.equal(fiadoBlocked.json.details.projectedBalanceClp, 5400);

    // Verify rollback left balance unchanged at $3.600
    const afterBlocked = await apiJson(
      baseUrl,
      `/api/fiado/customers/${neighbor.id}`
    );
    assert.equal(afterBlocked.json.customer.currentBalanceClp, 3600);

    // 4. FIADO checkout over soft limit WITH confirmOverLimit: true -> 201
    const fiadoConfirmed = await apiJson(baseUrl, '/api/sales/checkout', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'fiado',
        customerId: neighbor.id,
        confirmOverLimit: true,
        items: [{ productId: unitProduct.id, quantity: 1 }],
      },
    });
    assert.equal(fiadoConfirmed.status, 201);
    assert.equal(fiadoConfirmed.json.customer.currentBalanceClp, 5400);
    assert.equal(fiadoConfirmed.json.customer.overCreditLimit, true);

    // 5. Legacy single-item POST /api/sales also enforces OVER_CREDIT_LIMIT when confirmOverLimit is false
    const legacyOverLimit = await apiJson(baseUrl, '/api/sales', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'fiado',
        customerId: neighbor.id,
        productId: unitProduct.id,
        quantity: 1,
        confirmOverLimit: false,
      },
    });
    assert.equal(legacyOverLimit.status, 409);
    assert.equal(legacyOverLimit.json.code, 'OVER_CREDIT_LIMIT');

    // 6. Recent sales summary reports both distinct checkoutCount (3), line-item salesCount (5), and checkoutId
    const recentSummary = await apiJson(baseUrl, '/api/sales/recent?limit=20');
    assert.equal(recentSummary.status, 200);
    assert.equal(recentSummary.json.today.checkoutCount, 3);
    assert.equal(recentSummary.json.today.salesCount, 5);
    assert.equal(recentSummary.json.today.cashTotalClp, 5100);
    assert.equal(recentSummary.json.today.fiadoTotalClp, 5400);
    assert.ok(
      typeof recentSummary.json.sales[0].checkoutId === 'string' &&
        recentSummary.json.sales[0].checkoutId.length > 0
    );

    // 7. Multi-item fiado checkout exposes full saleItems array on customer ledger
    const multiFiado = await apiJson(baseUrl, '/api/sales/checkout', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'fiado',
        customerId: neighbor.id,
        confirmOverLimit: true,
        items: [
          { productId: unitProduct.id, quantity: 1 },
          { productId: weightedProduct.id, grams: 250 },
        ],
      },
    });
    assert.equal(multiFiado.status, 201);
    const ledgerRes = await apiJson(
      baseUrl,
      `/api/fiado/customers/${neighbor.id}/ledger`
    );
    assert.equal(ledgerRes.status, 200);
    assert.equal(ledgerRes.json.entries[0].saleItems.length, 2);
    assert.equal(ledgerRes.json.entries[0].saleItems[0].productName, unitProduct.name);
    assert.equal(ledgerRes.json.entries[0].saleItems[1].productName, weightedProduct.name);
  });

  it('records atomic batch purchases and rolls back entire batch on invalid item', async () => {
    // Invalid second item must roll back first item completely
    const badBatch = await apiJson(baseUrl, '/api/purchases/batch', {
      method: 'POST',
      body: {
        operatorId,
        sourceType: 'wholesale',
        supplierName: 'Coca-Cola',
        note: 'Camión con error',
        items: [
          {
            productId: unitProduct.id,
            packs: 2,
            unitsPerPack: 6,
            packCostClp: 7200,
          },
          {
            productId: 999999,
            quantity: 1,
            totalCostClp: 1000,
          },
        ],
      },
    });
    assert.equal(badBatch.status, 404);

    // Stock of unitProduct must still be -6 (-2 cash, -2 fiado, -1 fiado, -1 multi-fiado)
    const prodBefore = await apiJson(baseUrl, `/api/products/${unitProduct.id}`);
    assert.equal(prodBefore.json.product.stockAmount, -6);

    // Valid batch purchase #1 (2 packs x 6 @ $7.200 = $14.400 -> $1.200/u + 5 kg tomatoes @ $5.500 -> $1.100/kg)
    const batch1 = await apiJson(baseUrl, '/api/purchases/batch', {
      method: 'POST',
      body: {
        operatorId,
        sourceType: 'wholesale',
        supplierName: 'Coca-Cola',
        note: 'Guía #100',
        items: [
          {
            productId: unitProduct.id,
            packs: 2,
            unitsPerPack: 6,
            packCostClp: 7200,
            updateProductCost: true,
          },
          {
            productId: weightedProduct.id,
            grams: 5000,
            totalCostClp: 5500,
            updateProductCost: true,
          },
        ],
      },
    });
    assert.equal(batch1.status, 201);
    assert.equal(batch1.json.itemCount, 2);
    assert.equal(batch1.json.totalCostClp, 19900);

    // Second purchase of unitProduct at higher cost ($7.800/pack -> $1.300/u) to trigger priceCreep
    const batch2 = await apiJson(baseUrl, '/api/purchases/batch', {
      method: 'POST',
      body: {
        operatorId,
        sourceType: 'wholesale',
        supplierName: 'Coca-Cola',
        note: 'Guía #101',
        items: [
          {
            productId: unitProduct.id,
            packs: 1,
            unitsPerPack: 6,
            packCostClp: 7800,
            updateProductCost: true,
          },
        ],
      },
    });
    assert.equal(batch2.status, 201);

    const prodAfter = await apiJson(baseUrl, `/api/products/${unitProduct.id}`);
    assert.equal(prodAfter.json.product.stockAmount, -6 + 12 + 6);
    assert.equal(prodAfter.json.product.costClp, 1300);
  });

  it('records stock adjustments, exposes adjustment history, and audits product/operator lifecycle', async () => {
    // Stock adjustment & GET /api/inventory/adjustments
    const adjRes = await apiJson(baseUrl, '/api/inventory/adjust', {
      method: 'POST',
      body: {
        operatorId,
        productId: unitProduct.id,
        newStockAmount: 15,
        reason: 'Conteo físico',
      },
    });
    assert.equal(adjRes.status, 201);
    assert.equal(adjRes.json.adjustment.previousStockAmount, 12);
    assert.equal(adjRes.json.adjustment.deltaAmount, 3);
    assert.equal(adjRes.json.adjustment.newStockAmount, 15);
    assert.equal(adjRes.json.adjustment.productName, unitProduct.name);

    const adjList = await apiJson(baseUrl, '/api/inventory/adjustments?limit=10');
    assert.equal(adjList.status, 200);
    assert.equal(adjList.json.adjustments.length, 1);
    assert.equal(adjList.json.adjustments[0].reason, 'Conteo físico');

    // Product status & delete require operatorId
    const badStatus = await apiJson(
      baseUrl,
      `/api/products/${unitProduct.id}/status`,
      { method: 'PATCH', body: { active: false } }
    );
    assert.equal(badStatus.status, 400);

    const badDeleteNoOp = await apiJson(
      baseUrl,
      `/api/products/${unitProduct.id}`,
      { method: 'DELETE', body: {} }
    );
    assert.equal(badDeleteNoOp.status, 400);

    // Unused product can be deactivated, reactivated, and deleted cleanly with operatorId
    const tempProd = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Producto Temporal',
        barcode: null,
        category: 'otros',
        pricingMode: 'unit',
        salePriceClp: 500,
        costClp: 300,
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(tempProd.status, 201);

    const deactivated = await apiJson(
      baseUrl,
      `/api/products/${tempProd.json.product.id}/status`,
      { method: 'PATCH', body: { active: false, operatorId } }
    );
    assert.equal(deactivated.status, 200);
    assert.equal(deactivated.json.product.active, false);
    assert.equal(deactivated.json.product.updatedByOperatorId, operatorId);

    const deletedTemp = await apiJson(
      baseUrl,
      `/api/products/${tempProd.json.product.id}`,
      { method: 'DELETE', body: { operatorId } }
    );
    assert.equal(deletedTemp.status, 200);
    assert.equal(deletedTemp.json.deletedId, tempProd.json.product.id);

    // Operator CRUD & last-active protection
    const blockDeactivateLast = await apiJson(
      baseUrl,
      `/api/operators/${operatorId}/status`,
      { method: 'PATCH', body: { operatorId, active: false } }
    );
    assert.equal(blockDeactivateLast.status, 409);

    const secondOp = await apiJson(baseUrl, '/api/operators', {
      method: 'POST',
      body: { operatorId, name: 'Sra. Rosa', pin: '1234' },
    });
    assert.equal(secondOp.status, 201);
    const secondOpId = secondOp.json.operator.id;

    const verifySecond = await apiJson(baseUrl, '/api/operators/verify-pin', {
      method: 'POST',
      body: { operatorId: secondOpId, pin: '1234' },
    });
    assert.equal(verifySecond.status, 200);

    const deactivateSecond = await apiJson(
      baseUrl,
      `/api/operators/${secondOpId}/status`,
      { method: 'PATCH', body: { operatorId, active: false } }
    );
    assert.equal(deactivateSecond.status, 200);
    assert.equal(deactivateSecond.json.operator.active, false);
  });

  it('computes cash close preview, enforces single daily close, and computes analytics accurately', async () => {
    // Record a fiado payment ($1.400) and a merma (500 g tomatoes @ $1.100/kg = $550)
    const paymentRes = await apiJson(baseUrl, '/api/fiado/entries', {
      method: 'POST',
      body: {
        customerId: neighbor.id,
        operatorId,
        entryType: 'payment',
        amountClp: 1400,
        note: 'Abono efectivo',
      },
    });
    assert.equal(paymentRes.status, 201);
    // Balance was 5400 + 2300 (multi-fiado: 1800 + 500) = 7700; minus 1400 = 6300
    assert.equal(paymentRes.json.customer.currentBalanceClp, 6300);

    const mermaRes = await apiJson(baseUrl, '/api/merma', {
      method: 'POST',
      body: {
        operatorId,
        productId: weightedProduct.id,
        grams: 500,
        reason: 'podrido',
        note: 'Tomates blandos',
      },
    });
    assert.equal(mermaRes.status, 201);
    assert.equal(mermaRes.json.merma.totalCostClp, 550);

    // Cash close preview
    const preview = await apiJson(baseUrl, '/api/cash-close/preview');
    assert.equal(preview.status, 200);
    assert.equal(preview.json.cashSalesClp, 5100);
    assert.equal(preview.json.fiadoPaymentsClp, 1400);
    assert.equal(preview.json.fiadoChargesClp, 7700);
    assert.equal(preview.json.mermaLossClp, 550);
    assert.equal(preview.json.alreadyClosedToday, false);
    assert.equal(preview.json.postCloseActivity, null);

    // Record cash close: opening 20.000 + cash 5.100 + abonos 1.400 = 26.500 expected; counted 26.000 => -500
    const closeRes = await apiJson(baseUrl, '/api/cash-close', {
      method: 'POST',
      body: {
        operatorId,
        openingCashClp: 20000,
        countedCashClp: 26000,
        note: 'Cierre de prueba',
      },
    });
    assert.equal(closeRes.status, 201);
    assert.equal(closeRes.json.cashClose.expectedCashClp, 26500);
    assert.equal(closeRes.json.cashClose.differenceClp, -500);

    // Second close on same day -> 409
    const duplicateClose = await apiJson(baseUrl, '/api/cash-close', {
      method: 'POST',
      body: {
        operatorId,
        openingCashClp: 20000,
        countedCashClp: 26500,
        note: null,
      },
    });
    assert.equal(duplicateClose.status, 409);

    // Record a post-close cash sale ($500 misc) and verify preview flags postCloseActivity
    const postCloseSale = await apiJson(baseUrl, '/api/sales/checkout', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'cash',
        items: [{ isMisc: true, amountClp: 500, miscDescription: 'Post cierre' }],
      },
    });
    assert.equal(postCloseSale.status, 201);

    const previewAfterClose = await apiJson(baseUrl, '/api/cash-close/preview');
    assert.equal(previewAfterClose.status, 200);
    assert.equal(previewAfterClose.json.alreadyClosedToday, true);
    assert.equal(
      previewAfterClose.json.postCloseActivity.hasPostCloseMovements,
      true
    );
    assert.equal(previewAfterClose.json.postCloseActivity.cashSalesCount, 1);
    assert.equal(previewAfterClose.json.postCloseActivity.cashSalesClp, 500);

    const historyRes = await apiJson(baseUrl, '/api/cash-close/history?limit=10');
    assert.equal(historyRes.status, 200);
    assert.equal(historyRes.json.closes.length, 1);

    // Analytics (7d & 30d) including Inventory Cash & Turnover
    const analytics7 = await apiJson(baseUrl, '/api/analytics?days=7');
    assert.equal(analytics7.status, 200);
    assert.equal(analytics7.json.marginTotals.revenueClp, 5100 + 7700 + 500);
    assert.equal(analytics7.json.marginTotals.mermaLossClp, 550);
    assert.equal(analytics7.json.paymentSummary.checkoutCount, 5);
    assert.equal(analytics7.json.paymentSummary.cashRevenueClp, 5600);
    assert.equal(analytics7.json.paymentSummary.fiadoRevenueClp, 7700);
    assert.equal(analytics7.json.fiadoHealth.totalReceivableClp, 6300);
    assert.equal(analytics7.json.priceCreep.length, 1);
    assert.equal(analytics7.json.priceCreep[0].earliestUnitCostClp, 1200);
    assert.equal(analytics7.json.priceCreep[0].latestUnitCostClp, 1300);
    assert.equal(analytics7.json.priceCreep[0].changeClp, 100);
    assert.equal(analytics7.json.singlePurchaseProductCount, 1);

    // Inventory Cash & Turnover assertions
    // unitProduct: 15 unid @ $1300 cost = $19.500; weightedProduct: 3750 g @ $1100/kg = $4.125
    assert.ok(analytics7.json.inventoryCash, 'inventoryCash should be present');
    assert.equal(
      analytics7.json.inventoryCash.productsWithPositiveStockCount,
      2
    );
    assert.equal(
      analytics7.json.inventoryCash.totalStockValueClp,
      19500 + 4125
    );
    assert.equal(analytics7.json.inventoryCash.topTiedUpCash.length, 2);
    assert.equal(analytics7.json.inventoryCash.fastMovers.length, 2);

    const analytics30 = await apiJson(baseUrl, '/api/analytics?days=30');
    assert.equal(analytics30.status, 200);
    assert.equal(analytics30.json.days, 30);
    assert.equal(analytics30.json.timeline.granularity, 'week');

    // Extended horizons (90d quarter & 365d full year) + invalid days rejection
    const analyticsBad = await apiJson(baseUrl, '/api/analytics?days=15');
    assert.equal(analyticsBad.status, 400);

    const analytics90 = await apiJson(baseUrl, '/api/analytics?days=90');
    assert.equal(analytics90.status, 200);
    assert.equal(analytics90.json.days, 90);
    assert.equal(analytics90.json.timeline.granularity, 'month');

    // Create a thin-margin and a loss product to verify marginAlerts + $10 rounding
    const lossProd = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Galletas Precio Bajo',
        barcode: null,
        category: 'confites',
        pricingMode: 'unit',
        salePriceClp: 500,
        costClp: 600,
        supplierName: 'Fruna',
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(lossProd.status, 201);

    const thinProd = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Aceite Margen Justo',
        barcode: null,
        category: 'abarrotes',
        pricingMode: 'unit',
        salePriceClp: 1000,
        costClp: 900,
        supplierName: 'Mayorista',
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(thinProd.status, 201);

    const analytics365 = await apiJson(baseUrl, '/api/analytics?days=365');
    assert.equal(analytics365.status, 200);
    assert.equal(analytics365.json.days, 365);
    assert.equal(analytics365.json.timeline.granularity, 'month');
    assert.ok(analytics365.json.timeline.buckets.length >= 12);
    assert.equal(analytics365.json.weekdayPattern.length, 7);
    assert.ok(analytics365.json.busiestWeekday !== null);
    assert.ok(analytics365.json.previousPeriod);
    assert.equal(analytics365.json.previousPeriod.hasData, false);
    assert.ok(Array.isArray(analytics365.json.insights));
    assert.ok(analytics365.json.insights.length >= 2);

    // Top sellers by true profit
    assert.ok(Array.isArray(analytics365.json.topSellers.byProfit));
    assert.ok(analytics365.json.topSellers.byProfit.length >= 1);
    assert.ok(analytics365.json.topSellers.byProfit[0].trueProfitClp > 0);

    // Margin alerts (loss comes first, then thin; suggestedPriceClp rounded up to $10)
    assert.equal(analytics365.json.marginAlerts.length, 2);
    assert.equal(analytics365.json.marginAlerts[0].severity, 'loss');
    assert.equal(analytics365.json.marginAlerts[0].suggestedPriceClp, 800);
    assert.equal(analytics365.json.marginAlerts[1].severity, 'thin');
    assert.equal(analytics365.json.marginAlerts[1].suggestedPriceClp % 10, 0);

    // Merma culprits (500 g tomatoes @ $550)
    assert.equal(analytics365.json.mermaCulprits.length, 1);
    assert.equal(analytics365.json.mermaCulprits[0].productId, weightedProduct.id);
    assert.equal(analytics365.json.mermaCulprits[0].mermaLossClp, 550);
    assert.ok(analytics365.json.mermaCulprits[0].mermaRatePct > 0);

    // Weekly demand guide splits Feria (verduras/frutas) and Todo el almacén (general)
    assert.ok(analytics365.json.weeklyDemandGuide);
    assert.equal(analytics365.json.weeklyDemandGuide.feria.length, 1);
    assert.equal(
      analytics365.json.weeklyDemandGuide.feria[0].productId,
      weightedProduct.id
    );
    assert.ok(
      analytics365.json.weeklyDemandGuide.feria[0].suggestedTwiceWeekly > 0
    );
    assert.equal(
      analytics365.json.weeklyDemandGuide.feria[0].highWasteWarning,
      true
    );
    assert.equal(analytics365.json.weeklyDemandGuide.general.length, 1);
    assert.equal(
      analytics365.json.weeklyDemandGuide.general[0].productId,
      unitProduct.id
    );
    assert.ok(
      analytics365.json.weeklyDemandGuide.general[0].suggestedWeeklyPacks >= 1
    );

    // Clean up test margin-alert products so later tests stay clean
    await apiJson(baseUrl, `/api/products/${lossProd.json.product.id}`, {
      method: 'DELETE',
      body: { operatorId },
    });
    await apiJson(baseUrl, `/api/products/${thinProd.json.product.id}`, {
      method: 'DELETE',
      body: { operatorId },
    });
  });

  it('creates and downloads VACUUM INTO backups and blocks path traversal attacks', async () => {
    const created = await apiJson(baseUrl, '/api/backups', {
      method: 'POST',
      body: { operatorId },
    });
    assert.equal(created.status, 201);
    const filename = created.json.backup.filename;
    assert.match(filename, /^store-\d{8}-\d{6}(?:-\d+)?\.db$/);

    const listed = await apiJson(baseUrl, '/api/backups');
    assert.equal(listed.status, 200);
    assert.ok(listed.json.backups.some((b) => b.filename === filename));
    assert.ok(
      listed.json.backups.some(
        (b) => b.kind === 'auto' && /^auto-store-\d{8}\.db$/.test(b.filename)
      ),
      'Automatic daily startup backup should be present'
    );
    assert.ok(listed.json.storage, 'storage health stats should be returned');
    assert.ok(listed.json.storage.dbSizeBytes > 0);
    assert.equal(listed.json.storage.autoBackupsCount >= 1, true);

    // Upload a valid 1x1 PNG product image and verify full ZIP export bundles both store.db and the photo
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const imgUpload = await apiJson(
      baseUrl,
      `/api/products/${unitProduct.id}/image`,
      {
        method: 'POST',
        body: {
          operatorId,
          imageDataUrl: `data:image/png;base64,${tinyPngBase64}`,
        },
      }
    );
    assert.equal(imgUpload.status, 200);
    assert.ok(imgUpload.json.product.imageFilename);

    const zipRes = await fetch(`${baseUrl}/api/backups/full-export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operatorId }),
    });
    assert.equal(zipRes.status, 200);
    assert.equal(zipRes.headers.get('content-type'), 'application/zip');
    const zipBytes = Buffer.from(await zipRes.arrayBuffer());
    // PKZIP local file header magic (PK\x03\x04) and EOCD signature (PK\x05\x06)
    assert.equal(zipBytes.readUInt32LE(0), 0x04034b50);
    assert.ok(zipBytes.includes(Buffer.from('store.db', 'utf8')));
    assert.ok(
      zipBytes.includes(
        Buffer.from(
          `product-images/${imgUpload.json.product.imageFilename}`,
          'utf8'
        )
      ),
      'Full ZIP backup must include saved product image'
    );
    assert.ok(zipBytes.includes(Buffer.from('LEEME-RESTAURAR.txt', 'utf8')));

    // Verify storage stats now report the saved product image cleanly
    const listedWithPhoto = await apiJson(baseUrl, '/api/backups');
    assert.equal(listedWithPhoto.status, 200);
    assert.equal(listedWithPhoto.json.storage.productImagesCount, 1);
    assert.equal(listedWithPhoto.json.storage.missingImageFilesCount, 0);

    // Download valid backup and verify SQLite magic header
    const downloadRes = await fetch(
      `${baseUrl}/api/backups/${encodeURIComponent(filename)}/download`
    );
    assert.equal(downloadRes.status, 200);
    const bytes = new Uint8Array(await downloadRes.arrayBuffer());
    const magic = Buffer.from(bytes.subarray(0, 16)).toString('utf8');
    assert.equal(magic, 'SQLite format 3\0');

    // Path traversal & invalid filenames must be rejected
    for (const badName of [
      '..%2Fstore.db',
      '..%5Cstore.db',
      'evil.txt',
      'store-20260101-000000.db.bak',
    ]) {
      const badRes = await fetch(
        `${baseUrl}/api/backups/${badName}/download`
      );
      assert.equal(badRes.status, 400, `Expected 400 for "${badName}"`);
    }

    const missingRes = await fetch(
      `${baseUrl}/api/backups/store-20990101-000000.db/download`
    );
    assert.equal(missingRes.status, 404);
  });

  it('supports brand, formatLabel, and productGroup across CRUD, multi-token search, and analytics', async () => {
    const mayo400 = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: "Mayonesa Hellmann's Clásica 400 g",
        barcode: '7805000000400',
        category: 'abarrotes',
        pricingMode: 'unit',
        salePriceClp: 2490,
        costClp: 1800,
        supplierName: 'Mayorista',
        brand: "Hellmann's",
        formatLabel: '400 g',
        productGroup: 'Mayonesa',
        defaultPackSize: 12,
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(mayo400.status, 201);
    assert.equal(mayo400.json.product.brand, "Hellmann's");
    assert.equal(mayo400.json.product.formatLabel, '400 g');
    assert.equal(mayo400.json.product.productGroup, 'Mayonesa');

    const mayoJb500 = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Mayonesa JB 500 g',
        barcode: '7805000000500',
        category: 'abarrotes',
        pricingMode: 'unit',
        salePriceClp: 1990,
        costClp: 1400,
        supplierName: 'Mayorista',
        brand: 'JB',
        formatLabel: '500 g',
        productGroup: 'Mayonesa',
        defaultPackSize: 12,
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(mayoJb500.status, 201);

    // Multi-token search across group + brand + format (out of order)
    const tokenSearch = await apiJson(
      baseUrl,
      '/api/products?q=mayo%20400%20hell'
    );
    assert.equal(tokenSearch.status, 200);
    assert.equal(tokenSearch.json.products.length, 1);
    assert.equal(tokenSearch.json.products[0].id, mayo400.json.product.id);

    // Filter by productGroup and brand
    const byGroup = await apiJson(
      baseUrl,
      '/api/products?productGroup=mayonesa'
    );
    assert.equal(byGroup.status, 200);
    assert.equal(byGroup.json.products.length, 2);

    const byBrand = await apiJson(baseUrl, '/api/products?brand=JB');
    assert.equal(byBrand.status, 200);
    assert.equal(byBrand.json.products.length, 1);
    assert.equal(byBrand.json.products[0].id, mayoJb500.json.product.id);

    // Record a sale for both brands and verify brandPerformance & groupPerformance analytics
    const saleRes = await apiJson(baseUrl, '/api/sales/checkout', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'cash',
        items: [
          { productId: mayo400.json.product.id, quantity: 2 },
          { productId: mayoJb500.json.product.id, quantity: 1 },
        ],
      },
    });
    assert.equal(saleRes.status, 201);

    const analytics = await apiJson(baseUrl, '/api/analytics?days=7');
    assert.equal(analytics.status, 200);
    assert.ok(Array.isArray(analytics.json.brandPerformance));
    assert.ok(Array.isArray(analytics.json.groupPerformance));

    const hellmanns = analytics.json.brandPerformance.find(
      (b) => b.label === "Hellmann's"
    );
    const jb = analytics.json.brandPerformance.find((b) => b.label === 'JB');
    const mayoGroup = analytics.json.groupPerformance.find(
      (g) => g.label === 'Mayonesa'
    );

    assert.ok(hellmanns, "Hellmann's brand rollup should exist");
    assert.equal(hellmanns.revenueClp, 4980);
    assert.equal(hellmanns.trueMarginClp, 1380);

    assert.ok(jb, 'JB brand rollup should exist');
    assert.equal(jb.revenueClp, 1990);
    assert.equal(jb.trueMarginClp, 590);

    assert.ok(mayoGroup, 'Mayonesa group rollup should exist');
    assert.equal(mayoGroup.productCount, 2);
    assert.equal(mayoGroup.unitsSold, 3);
    assert.equal(mayoGroup.revenueClp, 6970);
    assert.equal(mayoGroup.trueMarginClp, 1970);
  });

  it('removes neighbors, products with history, operators, and backups safely while keeping immutable records', async () => {
    // 1. Neighbor with zero entries hard-deletes cleanly
    const unusedNeighborRes = await apiJson(baseUrl, '/api/fiado/customers', {
      method: 'POST',
      body: {
        operatorId,
        name: 'Vecino Sin Movimientos',
        nicknameOrNote: null,
        phone: null,
        creditLimitClp: null,
        active: true,
      },
    });
    assert.equal(unusedNeighborRes.status, 201);
    const unusedNeighborId = unusedNeighborRes.json.customer.id;

    const hardDeleteNeighbor = await apiJson(
      baseUrl,
      `/api/fiado/customers/${unusedNeighborId}`,
      { method: 'DELETE', body: { operatorId } }
    );
    assert.equal(hardDeleteNeighbor.status, 200);
    assert.equal(hardDeleteNeighbor.json.mode, 'deleted');

    // 2. Neighbor WITH unpaid balance cannot be deleted (409) until settled to $0
    const blockedDebtDelete = await apiJson(
      baseUrl,
      `/api/fiado/customers/${neighbor.id}`,
      { method: 'DELETE', body: { operatorId } }
    );
    assert.equal(blockedDebtDelete.status, 409);

    const ledgerBeforePay = await apiJson(
      baseUrl,
      `/api/fiado/customers/${neighbor.id}/ledger`
    );
    assert.equal(ledgerBeforePay.status, 200);
    const owedAmount = ledgerBeforePay.json.customer.currentBalanceClp;
    assert.ok(owedAmount > 0);

    const settleRes = await apiJson(baseUrl, '/api/fiado/entries', {
      method: 'POST',
      body: {
        customerId: neighbor.id,
        operatorId,
        entryType: 'payment',
        amountClp: owedAmount,
        note: 'Pago total previo a archivar',
      },
    });
    assert.equal(settleRes.status, 201);
    assert.equal(settleRes.json.customer.currentBalanceClp, 0);

    const archiveNeighbor = await apiJson(
      baseUrl,
      `/api/fiado/customers/${neighbor.id}`,
      { method: 'DELETE', body: { operatorId } }
    );
    assert.equal(archiveNeighbor.status, 200);
    assert.equal(archiveNeighbor.json.mode, 'archived');

    const customersAfterDelete = await apiJson(
      baseUrl,
      '/api/fiado/customers?includeInactive=true'
    );
    assert.equal(customersAfterDelete.status, 200);
    assert.equal(
      customersAfterDelete.json.customers.some((c) => c.id === neighbor.id),
      false
    );

    const deletedLedger = await apiJson(
      baseUrl,
      `/api/fiado/customers/${neighbor.id}/ledger`
    );
    assert.equal(deletedLedger.status, 404);

    // 3. Product WITH sales history archives cleanly and frees its barcode for reuse
    const reusableBarcode = '7809999000123';
    const prodWithSaleRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Galletas Prueba Borrado',
        barcode: reusableBarcode,
        category: 'confites',
        pricingMode: 'unit',
        salePriceClp: 1000,
        costClp: 600,
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(prodWithSaleRes.status, 201);
    const prodWithSaleId = prodWithSaleRes.json.product.id;

    const saleOfProd = await apiJson(baseUrl, '/api/sales/checkout', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'cash',
        items: [{ productId: prodWithSaleId, quantity: 1 }],
      },
    });
    assert.equal(saleOfProd.status, 201);

    const archiveProduct = await apiJson(
      baseUrl,
      `/api/products/${prodWithSaleId}`,
      { method: 'DELETE', body: { operatorId } }
    );
    assert.equal(archiveProduct.status, 200);
    assert.equal(archiveProduct.json.mode, 'archived');

    const prodLookupAfter = await apiJson(
      baseUrl,
      `/api/products/${prodWithSaleId}`
    );
    assert.equal(prodLookupAfter.status, 404);

    const reusedBarcodeRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Galletas Nuevo Código Reutilizado',
        barcode: reusableBarcode,
        category: 'confites',
        pricingMode: 'unit',
        salePriceClp: 1100,
        costClp: 650,
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(reusedBarcodeRes.status, 201);

    // 4. Operator deletion: blocks deleting last active operator; deletes inactive/extra operator cleanly
    const blockDeleteLastOp = await apiJson(
      baseUrl,
      `/api/operators/${operatorId}`,
      { method: 'DELETE', body: { operatorId } }
    );
    assert.equal(blockDeleteLastOp.status, 409);

    const tempOpRes = await apiJson(baseUrl, '/api/operators', {
      method: 'POST',
      body: { operatorId, name: 'Temporal Turno', pin: '4321' },
    });
    assert.equal(tempOpRes.status, 201);
    const tempOpId = tempOpRes.json.operator.id;

    const deleteTempOp = await apiJson(baseUrl, `/api/operators/${tempOpId}`, {
      method: 'DELETE',
      body: { operatorId },
    });
    assert.equal(deleteTempOp.status, 200);
    assert.equal(deleteTempOp.json.mode, 'deleted');

    // 5. Backup deletion: deletes valid backup file and rejects path traversal
    const createdBackup = await apiJson(baseUrl, '/api/backups', {
      method: 'POST',
      body: { operatorId },
    });
    assert.equal(createdBackup.status, 201);
    const targetBackupFilename = createdBackup.json.backup.filename;

    const badDeleteTraversal = await apiJson(
      baseUrl,
      `/api/backups/${encodeURIComponent('../store.db')}`,
      { method: 'DELETE', body: { operatorId } }
    );
    assert.equal(badDeleteTraversal.status, 400);

    const deletedBackup = await apiJson(
      baseUrl,
      `/api/backups/${encodeURIComponent(targetBackupFilename)}`,
      { method: 'DELETE', body: { operatorId } }
    );
    assert.equal(deletedBackup.status, 200);
    assert.equal(deletedBackup.json.deletedFilename, targetBackupFilename);

    const backupsAfterDelete = await apiJson(baseUrl, '/api/backups');
    assert.equal(backupsAfterDelete.status, 200);
    assert.equal(
      backupsAfterDelete.json.backups.some(
        (b) => b.filename === targetBackupFilename
      ),
      false
    );
  });

  it('supports dynamic categories CRUD, delete protection when in use, and decoupled unit bread pricing', async () => {
    // Seeded categories exposed via /api/config and /api/categories
    const cfgRes = await apiJson(baseUrl, '/api/config');
    assert.equal(cfgRes.status, 200);
    assert.ok(Array.isArray(cfgRes.json.config.categories));
    assert.equal(cfgRes.json.config.categories.length, 8);

    // Create custom categories (electronics, toys)
    const elecRes = await apiJson(baseUrl, '/api/categories', {
      method: 'POST',
      body: {
        operatorId,
        name: 'Electrónica y Cargadores',
        iconKey: 'electronics',
        colorToken: 'cerulean',
        isPerishable: false,
      },
    });
    assert.equal(elecRes.status, 201);
    assert.equal(elecRes.json.category.slug, 'electronica-y-cargadores');

    const toysRes = await apiJson(baseUrl, '/api/categories', {
      method: 'POST',
      body: {
        operatorId,
        name: 'Juguetes',
        iconKey: 'toy',
        colorToken: 'lavender',
      },
    });
    assert.equal(toysRes.status, 201);
    assert.equal(toysRes.json.category.slug, 'juguetes');
    assert.equal(toysRes.json.category.productCount, 0);
    assert.equal(toysRes.json.category.archivedProductCount, 0);

    // Duplicate name rejected with 409
    const dupCat = await apiJson(baseUrl, '/api/categories', {
      method: 'POST',
      body: { operatorId, name: 'juguetes' },
    });
    assert.equal(dupCat.status, 409);

    // Rename category keeping slug stable
    const renamedCat = await apiJson(
      baseUrl,
      '/api/categories/electronica-y-cargadores',
      {
        method: 'PATCH',
        body: { operatorId, name: 'Electrónica y Cables' },
      }
    );
    assert.equal(renamedCat.status, 200);
    assert.equal(renamedCat.json.category.name, 'Electrónica y Cables');
    assert.equal(renamedCat.json.category.slug, 'electronica-y-cargadores');

    // Create Pan Hallulla sold per UNIT (decoupled from forced weight_g)
    const hallullaRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Pan Hallulla',
        barcode: null,
        category: 'pan',
        pricingMode: 'unit',
        salePriceClp: 250,
        costClp: 150,
        supplierName: 'Panadería El Sol',
        quickAccess: true,
        active: true,
        operatorId,
      },
    });
    assert.equal(hallullaRes.status, 201);
    assert.equal(hallullaRes.json.product.pricingMode, 'unit');

    // Create product inside custom category
    const chargerRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Cargador USB-C',
        barcode: '7809988776655',
        category: 'electronica-y-cargadores',
        pricingMode: 'unit',
        salePriceClp: 4990,
        costClp: 2800,
        supplierName: 'Importadora Central',
        brand: 'Anker',
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(chargerRes.status, 201);

    // Sell both items
    const saleRes = await apiJson(baseUrl, '/api/sales/checkout', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'cash',
        items: [
          { productId: hallullaRes.json.product.id, quantity: 4 },
          { productId: chargerRes.json.product.id, quantity: 1 },
        ],
      },
    });
    assert.equal(saleRes.status, 201);

    // Analytics includes custom category with dynamic categoryName
    const analytics = await apiJson(baseUrl, '/api/analytics?days=7');
    assert.equal(analytics.status, 200);
    const elecMargin = analytics.json.marginByCategory.find(
      (c) => c.category === 'electronica-y-cargadores'
    );
    assert.ok(elecMargin, 'Custom category should appear in marginByCategory');
    assert.equal(elecMargin.categoryName, 'Electrónica y Cables');
    assert.equal(elecMargin.revenueClp, 4990);
    assert.equal(elecMargin.isProduce, false);

    // Block deleting category in use (409) and system category 'otros' (409)
    const blockedDelete = await apiJson(
      baseUrl,
      '/api/categories/electronica-y-cargadores',
      { method: 'DELETE', body: { operatorId } }
    );
    assert.equal(blockedDelete.status, 409);

    const blockedOtros = await apiJson(baseUrl, '/api/categories/otros', {
      method: 'DELETE',
      body: { operatorId },
    });
    assert.equal(blockedOtros.status, 409);

    // Allow deleting unused custom category
    const deletedUnused = await apiJson(baseUrl, '/api/categories/juguetes', {
      method: 'DELETE',
      body: { operatorId },
    });
    assert.equal(deletedUnused.status, 200);
    assert.equal(deletedUnused.json.deletedSlug, 'juguetes');

    // Reject product with unknown category slug
    const badCatProd = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Inválido',
        category: 'no-existe',
        pricingMode: 'unit',
        salePriceClp: 1000,
        costClp: 500,
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(badCatProd.status, 400);

    // Legacy pricingMode 'pan' normalizes cleanly to 'weight_g'
    const legacyPanProd = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Pan Amasado Kilo',
        category: 'pan',
        pricingMode: 'pan',
        salePriceClp: 2200,
        costClp: 1400,
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(legacyPanProd.status, 201);
    assert.equal(legacyPanProd.json.product.pricingMode, 'weight_g');
  });

  it('consolidates monthly bread price updates, history, and daily kg/dozen deliveries', async () => {
    // Config exposes breadPricing defaults ($250/u, $3.000/docena, $2.500/docena cost -> $208/u)
    const cfgRes = await apiJson(baseUrl, '/api/config');
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgRes.json.config.breadPricing.salePriceUnitClp, 250);
    assert.equal(cfgRes.json.config.breadPricing.dozenSalePriceClp, 3000);
    assert.equal(cfgRes.json.config.breadPricing.costBasis, 'dozen');
    assert.equal(cfgRes.json.config.breadPricing.costInputClp, 2500);
    assert.equal(cfgRes.json.config.breadPricing.computedUnitCostClp, 208);

    // Create Marraqueta (linked), Hallulla (linked), and Pan de Molde (NOT linked)
    const hallullaRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Hallulla Fresca',
        category: 'pan',
        pricingMode: 'unit',
        salePriceClp: 250,
        costClp: 208,
        usesBreadPricing: true,
        quickAccess: true,
        active: true,
        operatorId,
      },
    });
    assert.equal(hallullaRes.status, 201);
    const hallullaId = hallullaRes.json.product.id;

    const marraquetaRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Marraqueta Fresca',
        category: 'pan',
        pricingMode: 'unit',
        salePriceClp: 250,
        costClp: 208,
        usesBreadPricing: true,
        quickAccess: true,
        active: true,
        operatorId,
      },
    });
    assert.equal(marraquetaRes.status, 201);
    const marraquetaId = marraquetaRes.json.product.id;

    const moldeRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Pan de Molde Especial',
        category: 'pan',
        pricingMode: 'unit',
        salePriceClp: 1990,
        costClp: 1400,
        usesBreadPricing: false,
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(moldeRes.status, 201);
    const moldeId = moldeRes.json.product.id;

    // Historical sale snapshot at $250 BEFORE monthly increase
    const oldSale = await apiJson(baseUrl, '/api/sales/checkout', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'cash',
        items: [{ productId: hallullaId, quantity: 4 }],
      },
    });
    assert.equal(oldSale.status, 201);
    assert.equal(oldSale.json.totalClp, 1000);

    // Monthly bread price update: $270/u, provider charges $2.640/docena ($220/u)
    const updateRes = await apiJson(baseUrl, '/api/bread-pricing/update', {
      method: 'POST',
      body: {
        operatorId,
        salePriceUnitClp: 270,
        costBasis: 'dozen',
        costInputClp: 2640,
        unitsPerKg: 10,
        effectiveDate: '2026-11-01',
        productIds: [hallullaId, marraquetaId],
        note: 'Alza noviembre panadería',
      },
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.json.config.salePriceUnitClp, 270);
    assert.equal(updateRes.json.config.computedUnitCostClp, 220);
    assert.equal(updateRes.json.history.length, 1);
    assert.equal(updateRes.json.history[0].effectiveDate, '2026-11-01');
    assert.equal(updateRes.json.history[0].updatedProductsCount, 2);

    const hallullaAfter = await apiJson(baseUrl, `/api/products/${hallullaId}`);
    assert.equal(hallullaAfter.json.product.salePriceClp, 270);
    assert.equal(hallullaAfter.json.product.costClp, 220);
    assert.equal(hallullaAfter.json.product.usesBreadPricing, true);

    // Pan de Molde was NOT checked, so price stays $1.990
    const moldeAfter = await apiJson(baseUrl, `/api/products/${moldeId}`);
    assert.equal(moldeAfter.json.product.salePriceClp, 1990);
    assert.equal(moldeAfter.json.product.usesBreadPricing, false);

    // Daily fresh bakery delivery: 9 kg (~90 panes @ 10/kg), $18.900 total ($210/u)
    // Split 50 Hallulla + 40 Marraqueta
    const deliveryRes = await apiJson(baseUrl, '/api/bread-pricing/delivery', {
      method: 'POST',
      body: {
        operatorId,
        supplierName: 'Panadería El Sol',
        inputMode: 'kg',
        unitsPerKg: 10,
        rawWeightGrams: 9000,
        totalCostClp: 18900,
        updateProductCost: true,
        note: 'Pan fresco mañana',
        allocations: [
          { productId: hallullaId, units: 50 },
          { productId: marraquetaId, units: 40 },
        ],
      },
    });
    assert.equal(deliveryRes.status, 201);
    assert.equal(deliveryRes.json.totalUnits, 90);
    assert.equal(deliveryRes.json.computedUnitCostClp, 210);
    const sumCost = deliveryRes.json.purchases.reduce(
      (acc, p) => acc + p.totalCostClp,
      0
    );
    assert.equal(sumCost, 18900);

    // Stock of Hallulla was -4, +50 => 46; Marraqueta 0 + 40 => 40
    const hallullaStock = await apiJson(baseUrl, `/api/products/${hallullaId}`);
    const marraquetaStock = await apiJson(
      baseUrl,
      `/api/products/${marraquetaId}`
    );
    assert.equal(hallullaStock.json.product.stockAmount, 46);
    assert.equal(hallullaStock.json.product.costClp, 210);
    assert.equal(marraquetaStock.json.product.stockAmount, 40);
  });

  it('serves /api/bootstrap and manages store logo upload, ETag 304, ZIP backup, and deletion', async () => {
    const bootRes = await apiJson(baseUrl, '/api/bootstrap');
    assert.equal(bootRes.status, 200);
    assert.equal(bootRes.json.status, 'ok');
    assert.equal(bootRes.json.database.journalMode, 'wal');
    assert.ok(bootRes.json.config);
    assert.ok(Array.isArray(bootRes.json.products));
    assert.ok(bootRes.json.recentSales);
    assert.ok(Array.isArray(bootRes.json.operators));
    assert.ok(Array.isArray(bootRes.json.fiadoCustomers));

    // Invalid payload must return 400
    const badLogoRes = await apiJson(baseUrl, '/api/settings/logo', {
      method: 'POST',
      body: {
        operatorId,
        imageDataUrl: 'data:image/png;base64,bm90LWEtcmVhbC1wbmc=',
      },
    });
    assert.equal(badLogoRes.status, 400);

    // Valid minimal 1x1 transparent PNG
    const tinyPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const uploadRes = await apiJson(baseUrl, '/api/settings/logo', {
      method: 'POST',
      body: { operatorId, imageDataUrl: tinyPngDataUrl },
    });
    assert.equal(uploadRes.status, 200);
    const logoUrl = uploadRes.json.config.store.logoUrl;
    assert.match(logoUrl, /^\/api\/store-logo\/store-logo-[a-f0-9]{16}\.png$/);

    // Fetch logo with ETag and verify 304 on If-None-Match
    const firstLogoFetch = await fetch(`${baseUrl}${logoUrl}`);
    assert.equal(firstLogoFetch.status, 200);
    assert.equal(firstLogoFetch.headers.get('content-type'), 'image/png');
    const etag = firstLogoFetch.headers.get('etag');
    assert.ok(etag);
    await firstLogoFetch.arrayBuffer();

    const cachedLogoFetch = await fetch(`${baseUrl}${logoUrl}`, {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(cachedLogoFetch.status, 304);

    // Update logo size & show-title flag
    const patchRes = await apiJson(baseUrl, '/api/settings', {
      method: 'PATCH',
      body: { operatorId, logoSize: 'large', logoShowTitle: false },
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.json.config.store.logoSize, 'large');
    assert.equal(patchRes.json.config.store.logoShowTitle, false);

    // Confirm logo is bundled in full ZIP backup
    const zipRes = await fetch(`${baseUrl}/api/backups/full-export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operatorId }),
    });
    assert.equal(zipRes.status, 200);
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    const expectedEntryName = `product-images/${logoUrl.split('/').pop()}`;
    assert.equal(
      zipBuf.includes(Buffer.from(expectedEntryName, 'utf8')),
      true,
      `Expected full ZIP backup to include "${expectedEntryName}"`
    );

    // Delete logo and confirm 404 on old URL
    const deleteRes = await apiJson(baseUrl, '/api/settings/logo', {
      method: 'DELETE',
      body: { operatorId },
    });
    assert.equal(deleteRes.status, 200);
    assert.equal(deleteRes.json.config.store.logoUrl, null);

    const goneRes = await fetch(`${baseUrl}${logoUrl}`);
    assert.equal(goneRes.status, 404);
  });

  it('creates product with audited initialStockAmount and requires operatorId when > 0', async () => {
    const noPinRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Galleta Sin PIN',
        category: 'confites',
        pricingMode: 'unit',
        salePriceClp: 500,
        costClp: 300,
        initialStockAmount: 24,
        quickAccess: false,
        active: true,
      },
    });
    assert.equal(noPinRes.status, 400);

    const createdRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Galleta Stock Inicial',
        category: 'confites',
        pricingMode: 'unit',
        salePriceClp: 500,
        costClp: 300,
        initialStockAmount: 24,
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(createdRes.status, 201);
    const createdId = createdRes.json.product.id;
    assert.equal(createdRes.json.product.stockAmount, 24);

    const adjustmentsRes = await apiJson(
      baseUrl,
      '/api/inventory/adjustments'
    );
    assert.equal(adjustmentsRes.status, 200);
    const initialAdj = adjustmentsRes.json.adjustments.find(
      (a) => a.productId === createdId && a.reason === 'Stock inicial'
    );
    assert.ok(initialAdj, 'Expected "Stock inicial" audit row');
    assert.equal(initialAdj.previousStockAmount, 0);
    assert.equal(initialAdj.deltaAmount, 24);
    assert.equal(initialAdj.newStockAmount, 24);
    assert.equal(initialAdj.operatorId, operatorId);
  });

  it('manages configurable returnable bottles across sales, cash close refunds, and atomic batch exchanges', async () => {
    // 1. Create a configurable plastic-pack returnable pool
    const createTypeRes = await apiJson(baseUrl, '/api/returnables/types', {
      method: 'POST',
      body: {
        operatorId,
        name: 'Pack Plástico Test 2 L',
        supplierName: 'Coca-Cola',
        containerLabel: 'pack plástico',
        bottlesPerCrate: 6,
        depositClp: 600,
        initialEmptyBottles: 0,
      },
    });
    assert.equal(createTypeRes.status, 201);
    const returnableTypeId = createTypeRes.json.type.id;
    assert.equal(createTypeRes.json.type.containerLabel, 'pack plástico');
    assert.equal(createTypeRes.json.type.bottlesPerCrate, 6);

    // 2. Create a returnable drink linked to that pool
    const drinkRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        operatorId,
        name: 'Coca-Cola 2 L Retornable Test',
        category: 'bebidas',
        pricingMode: 'unit',
        salePriceClp: 1900,
        costClp: 1400,
        defaultPackSize: 6,
        returnableTypeId,
        quickAccess: false,
        active: true,
      },
    });
    assert.equal(drinkRes.status, 201);
    const drinkId = drinkRes.json.product.id;
    assert.equal(drinkRes.json.product.returnableTypeId, returnableTypeId);

    // 3. Sell 2 units with 1 missing bottle -> $3.800 + $600 deposit = $4.400, +1 empty in bodega
    const checkoutRes = await apiJson(baseUrl, '/api/sales/checkout', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'cash',
        items: [
          {
            productId: drinkId,
            quantity: 2,
            missingReturnableBottles: 1,
          },
        ],
      },
    });
    assert.equal(checkoutRes.status, 201);
    assert.equal(checkoutRes.json.totalClp, 4400);
    assert.equal(checkoutRes.json.sales[0].returnableDepositClp, 600);
    assert.equal(checkoutRes.json.sales[0].returnableBottlesReturned, 1);
    assert.equal(checkoutRes.json.sales[0].returnableBottlesCharged, 1);

    const overviewAfterSale = await apiJson(baseUrl, '/api/returnables');
    assert.equal(overviewAfterSale.status, 200);
    const poolAfterSale = overviewAfterSale.json.types.find(
      (t) => t.id === returnableTypeId
    );
    assert.equal(poolAfterSale.emptyBottlesCount, 1);

    // 4. Customer returns 1 empty bottle with cash refund ($600)
    const retRes = await apiJson(baseUrl, '/api/returnables/movements', {
      method: 'POST',
      body: {
        operatorId,
        returnableTypeId,
        action: 'customer_return',
        bottlesCount: 1,
        refundDeposit: true,
        note: 'Devolución envase cliente',
      },
    });
    assert.equal(retRes.status, 201);
    assert.equal(retRes.json.type.emptyBottlesCount, 2);

    // Verify cash close preview tracks the $600 refund
    const closePreview = await apiJson(baseUrl, '/api/cash-close/preview');
    assert.equal(closePreview.status, 200);
    assert.ok(closePreview.json.returnableRefundsClp >= 600);

    // 5. Batch purchase trying to exchange 3 empties when only 2 exist -> 409 atomic rollback
    const failBatch = await apiJson(baseUrl, '/api/purchases/batch', {
      method: 'POST',
      body: {
        operatorId,
        sourceType: 'wholesale',
        supplierName: 'Coca-Cola',
        items: [
          {
            productId: drinkId,
            quantity: 6,
            totalCostClp: 8400,
            updateProductCost: true,
          },
        ],
        returnableExchanges: [{ returnableTypeId, bottlesExchanged: 3 }],
      },
    });
    assert.equal(failBatch.status, 409);

    // 6. Batch purchase exchanging 2 empties -> succeeds, bodega empties drops to 0
    const okBatch = await apiJson(baseUrl, '/api/purchases/batch', {
      method: 'POST',
      body: {
        operatorId,
        sourceType: 'wholesale',
        supplierName: 'Coca-Cola',
        items: [
          {
            productId: drinkId,
            quantity: 6,
            totalCostClp: 8400,
            updateProductCost: true,
          },
        ],
        returnableExchanges: [{ returnableTypeId, bottlesExchanged: 2 }],
      },
    });
    assert.equal(okBatch.status, 201);
    const poolAfterBatch = okBatch.json.returnableTypes.find(
      (t) => t.id === returnableTypeId
    );
    assert.equal(poolAfterBatch.emptyBottlesCount, 0);
  });

  it('tracks supplier invoices (factura, N° factura, pending->paid) and Coca-Cola/CCU/Fruna overview', async () => {
    const prodRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        operatorId,
        name: 'Fanta Naranja Lata 350 ml',
        category: 'bebidas',
        pricingMode: 'unit',
        salePriceClp: 1000,
        costClp: 650,
        supplierName: 'Coca-Cola',
        defaultPackSize: 6,
        quickAccess: false,
        active: true,
      },
    });
    assert.equal(prodRes.status, 201);
    const fantaId = prodRes.json.product.id;

    // Record a pending factura with structured invoiceNumber & printed total
    const invRes = await apiJson(baseUrl, '/api/purchases/batch', {
      method: 'POST',
      body: {
        operatorId,
        sourceType: 'wholesale',
        supplierName: 'Coca-Cola',
        documentType: 'factura',
        invoiceNumber: '482910',
        invoiceTotalClp: 15600,
        paymentStatus: 'pending',
        paymentMethod: 'credit',
        note: 'Camión jueves',
        items: [
          {
            productId: fantaId,
            packs: 4,
            unitsPerPack: 6,
            packCostClp: 3900,
            updateProductCost: true,
          },
        ],
      },
    });
    assert.equal(invRes.status, 201);
    assert.ok(invRes.json.purchaseBatchId);
    assert.equal(invRes.json.documentType, 'factura');
    assert.equal(invRes.json.invoiceNumber, '482910');
    assert.equal(invRes.json.paymentStatus, 'pending');
    const batchId = invRes.json.purchaseBatchId;

    // Suppliers overview serves live multi-supplier directory with pinned distributors and invoice totals
    const overviewRes = await apiJson(
      baseUrl,
      '/api/inventory/suppliers/overview'
    );
    assert.equal(overviewRes.status, 200);
    const overviewNames = overviewRes.json.suppliers.map((s) => s.supplierName);
    for (const expected of ['Coca-Cola', 'CCU', 'Fruna', 'Panadería']) {
      assert.ok(
        overviewNames.includes(expected),
        `Expected seeded supplier "${expected}" in overview`
      );
    }
    const cocaCard = overviewRes.json.suppliers.find(
      (s) => s.supplierName === 'Coca-Cola'
    );
    assert.ok(cocaCard, 'Coca-Cola card should exist');
    assert.equal(cocaCard.isPinned, true);
    assert.equal(cocaCard.pendingInvoicesCount, 1);
    assert.equal(cocaCard.pendingAmountClp, 15600);
    assert.equal(cocaCard.lastInvoiceNumber, '482910');

    // Search grouped invoices by N° de factura
    const listRes = await apiJson(
      baseUrl,
      '/api/inventory/invoices?q=482910'
    );
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.invoices.length, 1);
    assert.equal(listRes.json.invoices[0].batchId, batchId);
    assert.equal(listRes.json.invoices[0].linesTotalClp, 15600);
    assert.equal(listRes.json.invoices[0].paymentStatus, 'pending');

    // Mark invoice as paid by transfer
    const payRes = await apiJson(
      baseUrl,
      `/api/inventory/invoices/${encodeURIComponent(batchId)}/payment`,
      {
        method: 'PATCH',
        body: { operatorId, paymentMethod: 'transfer' },
      }
    );
    assert.equal(payRes.status, 200);
    assert.equal(payRes.json.invoice.paymentStatus, 'paid');
    assert.equal(payRes.json.invoice.paymentMethod, 'transfer');

    // Second mark must return 409
    const dupPayRes = await apiJson(
      baseUrl,
      `/api/inventory/invoices/${encodeURIComponent(batchId)}/payment`,
      {
        method: 'PATCH',
        body: { operatorId, paymentMethod: 'cash' },
      }
    );
    assert.equal(dupPayRes.status, 409);
  });

  it('archives operators referenced only by newer tables, tracks returnables in POST /api/sales, splits bread deliveries safely, and reconciles analytics', async () => {
    // 1. Operator referenced only by product_categories, bread_price_history, returnables, or paid_by_operator_id must archive (not 500)
    const opCatRes = await apiJson(baseUrl, '/api/operators', {
      method: 'POST',
      body: { operatorId, name: 'Op Categorias', pin: '1111' },
    });
    assert.equal(opCatRes.status, 201);
    const opCatId = opCatRes.json.operator.id;
    const catRes = await apiJson(baseUrl, '/api/categories', {
      method: 'POST',
      body: {
        operatorId: opCatId,
        name: 'Bazar Test',
        iconKey: 'general',
        colorToken: 'sky',
        isPerishable: false,
      },
    });
    assert.equal(catRes.status, 201);
    const delOpCat = await apiJson(baseUrl, `/api/operators/${opCatId}`, {
      method: 'DELETE',
      body: { operatorId },
    });
    assert.equal(delOpCat.status, 200);
    assert.equal(delOpCat.json.mode, 'archived');

    // 2. Reject impossible calendar date on bread pricing update
    const badDateRes = await apiJson(baseUrl, '/api/bread-pricing/update', {
      method: 'POST',
      body: {
        operatorId,
        salePriceUnitClp: 250,
        costBasis: 'dozen',
        costInputClp: 2500,
        unitsPerKg: 10,
        effectiveDate: '2026-02-31',
      },
    });
    assert.equal(badDateRes.status, 400);

    // 3. Bread delivery proportional split edge case (3 varieties, totalCostClp = 3 -> 1 CLP each, grouped batch)
    const b1 = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        operatorId,
        name: 'Pan Split A',
        category: 'pan',
        pricingMode: 'unit',
        salePriceClp: 250,
        costClp: 200,
        usesBreadPricing: true,
        quickAccess: false,
        active: true,
      },
    });
    const b2 = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        operatorId,
        name: 'Pan Split B',
        category: 'pan',
        pricingMode: 'unit',
        salePriceClp: 250,
        costClp: 200,
        usesBreadPricing: true,
        quickAccess: false,
        active: true,
      },
    });
    const b3 = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        operatorId,
        name: 'Pan Split C',
        category: 'pan',
        pricingMode: 'unit',
        salePriceClp: 250,
        costClp: 200,
        usesBreadPricing: true,
        quickAccess: false,
        active: true,
      },
    });
    assert.equal(b1.status, 201);
    assert.equal(b2.status, 201);
    assert.equal(b3.status, 201);

    // PUT /api/products/:id omitting usesBreadPricing must preserve true
    const editBreadRes = await apiJson(
      baseUrl,
      `/api/products/${b1.json.product.id}`,
      {
        method: 'PUT',
        body: {
          operatorId,
          name: 'Pan Split A Editado',
          category: 'pan',
          pricingMode: 'unit',
          salePriceClp: 250,
          costClp: 200,
          active: true,
        },
      }
    );
    assert.equal(editBreadRes.status, 200);
    assert.equal(editBreadRes.json.product.usesBreadPricing, true);

    // PUT /api/products/:id changing active without operatorId must return 401
    const deactivateNoOp = await apiJson(
      baseUrl,
      `/api/products/${b1.json.product.id}`,
      {
        method: 'PUT',
        body: {
          name: 'Pan Split A Editado',
          category: 'pan',
          pricingMode: 'unit',
          salePriceClp: 250,
          costClp: 200,
          active: false,
        },
      }
    );
    assert.equal(deactivateNoOp.status, 401);

    const splitDelRes = await apiJson(baseUrl, '/api/bread-pricing/delivery', {
      method: 'POST',
      body: {
        operatorId,
        supplierName: 'Panadería Test Split',
        inputMode: 'unit',
        unitsPerKg: 10,
        totalCostClp: 3,
        updateProductCost: false,
        allocations: [
          { productId: b1.json.product.id, units: 1 },
          { productId: b2.json.product.id, units: 1 },
          { productId: b3.json.product.id, units: 1 },
        ],
      },
    });
    assert.equal(splitDelRes.status, 201);
    assert.equal(splitDelRes.json.purchases.length, 3);
    assert.ok(splitDelRes.json.purchases[0].purchaseBatchId);
    assert.equal(
      splitDelRes.json.purchases[0].purchaseBatchId,
      splitDelRes.json.purchases[2].purchaseBatchId
    );
    assert.equal(
      splitDelRes.json.purchases.reduce((sum, p) => sum + p.totalCostClp, 0),
      3
    );

    // 4. POST /api/sales (recordQuickSale) tracks returnable bottle deposits properly
    const poolRes = await apiJson(baseUrl, '/api/returnables/types', {
      method: 'POST',
      body: {
        operatorId,
        name: 'Envase QuickSale Test',
        supplierName: 'CCU',
        containerLabel: 'jaba',
        bottlesPerCrate: 9,
        depositClp: 500,
        initialEmptyBottles: 0,
      },
    });
    assert.equal(poolRes.status, 201);
    const poolId = poolRes.json.type.id;

    const drinkRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        operatorId,
        name: 'Bebida Ret QuickSale',
        category: 'bebidas',
        pricingMode: 'unit',
        salePriceClp: 1500,
        costClp: 900,
        returnableTypeId: poolId,
        quickAccess: false,
        active: true,
      },
    });
    assert.equal(drinkRes.status, 201);

    const quickSaleRes = await apiJson(baseUrl, '/api/sales', {
      method: 'POST',
      body: {
        operatorId,
        productId: drinkRes.json.product.id,
        paymentMethod: 'cash',
        quantity: 2,
        missingReturnableBottles: 1,
      },
    });
    assert.equal(quickSaleRes.status, 201);
    assert.equal(quickSaleRes.json.sale.returnableDepositClp, 500);
    assert.equal(quickSaleRes.json.sale.returnableBottlesCharged, 1);
    assert.equal(quickSaleRes.json.sale.returnableBottlesReturned, 1);
    assert.equal(quickSaleRes.json.sale.totalClp, 3500);
    const updatedPool = quickSaleRes.json.returnableTypes.find(
      (t) => t.id === poolId
    );
    assert.equal(updatedPool.emptyBottlesCount, 1);

    // 5. GET /api/returnables rejects invalid limit cleanly (400)
    const badRetLimit = await apiJson(baseUrl, '/api/returnables?limit=abc');
    assert.equal(badRetLimit.status, 400);

    // 6. Analytics revenue & timeline reconcile identically after returnable deposits
    const analyticsRes = await apiJson(baseUrl, '/api/analytics?days=7');
    assert.equal(analyticsRes.status, 200);
    const a = analyticsRes.json;
    const timelineRevenueSum = a.timeline.buckets.reduce(
      (sum, b) => sum + b.revenueClp,
      0
    );
    const timelineMarginSum = a.timeline.buckets.reduce(
      (sum, b) => sum + b.trueMarginClp,
      0
    );
    assert.equal(timelineRevenueSum, a.marginTotals.revenueClp);
    assert.equal(timelineMarginSum, a.marginTotals.trueMarginClp);
    assert.equal(a.paymentSummary.totalRevenueClp, a.marginTotals.revenueClp);
  });

  it('prorates shipping cost into landed unit cost, updates sale prices inside batch purchases, and supports atomic bulk price updates', async () => {
    const p1Res = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Galleta Online A',
        category: 'confites',
        pricingMode: 'unit',
        salePriceClp: 1000,
        costClp: 600,
        supplierName: 'Web Mayorista',
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(p1Res.status, 201);
    const p1Id = p1Res.json.product.id;

    const p2Res = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Galleta Online B',
        category: 'confites',
        pricingMode: 'unit',
        salePriceClp: 1200,
        costClp: 700,
        supplierName: 'Web Mayorista',
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(p2Res.status, 201);
    const p2Id = p2Res.json.product.id;

    // Batch purchase with odd shipping cost ($1.001) across 2 lines ($10.000 + $10.000)
    // Largest-remainder ensures exact sum: 501 + 500 = 1001
    const batchRes = await apiJson(baseUrl, '/api/purchases/batch', {
      method: 'POST',
      body: {
        operatorId,
        sourceType: 'wholesale',
        supplierName: 'Web Mayorista',
        documentType: 'factura',
        invoiceNumber: 'WEB-101',
        invoiceTotalClp: 21001,
        paymentStatus: 'pending',
        shippingCostClp: 1001,
        prorateShippingIntoCost: true,
        items: [
          {
            productId: p1Id,
            quantity: 10,
            totalCostClp: 10000,
            updateProductCost: true,
            newSalePriceClp: 1450,
            note: 'Vence 2027-06',
          },
          {
            productId: p2Id,
            quantity: 10,
            totalCostClp: 10000,
            updateProductCost: true,
            note: 'Promo caja',
          },
        ],
      },
    });
    assert.equal(batchRes.status, 201);
    assert.equal(batchRes.json.totalCostClp, 20000);
    assert.equal(batchRes.json.shippingTotalClp, 1001);
    assert.equal(batchRes.json.grandTotalClp, 21001);

    const shippingSum = batchRes.json.purchases.reduce(
      (sum, row) => sum + row.shippingCostClp,
      0
    );
    assert.equal(shippingSum, 1001);
    assert.equal(batchRes.json.purchases[0].computedUnitCostClp, 1050); // round(10501 / 10)
    assert.equal(batchRes.json.purchases[1].computedUnitCostClp, 1050); // round(10500 / 10)

    const p1After = await apiJson(baseUrl, `/api/products/${p1Id}`);
    assert.equal(p1After.json.product.salePriceClp, 1450);
    assert.equal(p1After.json.product.costClp, 1050);
    assert.equal(p1After.json.product.updatedByOperatorId, operatorId);

    // Invoice summary & supplier overview report grandTotalClp accurately
    const invRes = await apiJson(
      baseUrl,
      '/api/inventory/invoices?supplier=Web%20Mayorista'
    );
    assert.equal(invRes.status, 200);
    const webInv = invRes.json.invoices.find((i) => i.invoiceNumber === 'WEB-101');
    assert.ok(webInv);
    assert.equal(webInv.linesTotalClp, 20000);
    assert.equal(webInv.shippingTotalClp, 1001);
    assert.equal(webInv.grandTotalClp, 21001);

    // Bulk price update validations: reject duplicates (400) & rollback missing product (404)
    const dupRes = await apiJson(baseUrl, '/api/products/bulk-prices', {
      method: 'POST',
      body: {
        operatorId,
        items: [
          { productId: p1Id, salePriceClp: 1500 },
          { productId: p1Id, salePriceClp: 1600 },
        ],
      },
    });
    assert.equal(dupRes.status, 400);

    const missingRes = await apiJson(baseUrl, '/api/products/bulk-prices', {
      method: 'POST',
      body: {
        operatorId,
        items: [
          { productId: p1Id, salePriceClp: 1990 },
          { productId: 9999999, salePriceClp: 2000 },
        ],
      },
    });
    assert.equal(missingRes.status, 404);
    const p1Unchanged = await apiJson(baseUrl, `/api/products/${p1Id}`);
    assert.equal(p1Unchanged.json.product.salePriceClp, 1450);

    // Missing operator rejected (400)
    const noOpRes = await apiJson(baseUrl, '/api/products/bulk-prices', {
      method: 'POST',
      body: {
        items: [{ productId: p1Id, salePriceClp: 1500 }],
      },
    });
    assert.equal(noOpRes.status, 400);

    // Valid atomic bulk update
    const bulkRes = await apiJson(baseUrl, '/api/products/bulk-prices', {
      method: 'POST',
      body: {
        operatorId,
        items: [
          { productId: p1Id, salePriceClp: 1550 },
          { productId: p2Id, salePriceClp: 1600, costClp: 980 },
        ],
      },
    });
    assert.equal(bulkRes.status, 200);
    assert.equal(bulkRes.json.updatedCount, 2);
    assert.equal(
      bulkRes.json.products.find((p) => p.id === p1Id).salePriceClp,
      1550
    );
    const p2Bulk = bulkRes.json.products.find((p) => p.id === p2Id);
    assert.equal(p2Bulk.salePriceClp, 1600);
    assert.equal(p2Bulk.costClp, 980);
  });

  it('supports Calendario CRUD, weekly/monthly recurrence rollover (Jan 31 -> Feb 28), day notes, and bootstrap alert summary', async () => {
    // Missing operator must be rejected (400)
    const noOpRes = await apiJson(baseUrl, '/api/calendar/events', {
      method: 'POST',
      body: {
        title: 'Sin operador',
        eventDate: '2026-01-15',
        eventType: 'store_task',
      },
    });
    assert.equal(noOpRes.status, 400);

    // Invalid time rejected (400)
    const badTimeRes = await apiJson(baseUrl, '/api/calendar/events', {
      method: 'POST',
      body: {
        operatorId,
        title: 'Hora mala',
        eventDate: '2026-01-15',
        eventTime: '25:99',
        eventType: 'store_task',
      },
    });
    assert.equal(badTimeRes.status, 400);

    // Create a monthly payment on Jan 31 -> completing rolls over to Feb 28 (non-leap year 2026)
    const jan31Res = await apiJson(baseUrl, '/api/calendar/events', {
      method: 'POST',
      body: {
        operatorId,
        title: 'Pago arriendo local',
        eventDate: '2026-01-31',
        eventTime: '09:30',
        eventType: 'payment_due',
        priority: 'important',
        amountClp: 250000,
        recurrence: 'monthly',
        notes: 'Transferir antes de mediodía',
      },
    });
    assert.equal(jan31Res.status, 201);
    const jan31Id = jan31Res.json.event.id;
    assert.equal(jan31Res.json.event.amountClp, 250000);
    assert.equal(jan31Res.json.event.recurrence, 'monthly');

    const completeJan31 = await apiJson(
      baseUrl,
      `/api/calendar/events/${jan31Id}/status`,
      {
        method: 'PATCH',
        body: { operatorId, status: 'completed', createNextOccurrence: true },
      }
    );
    assert.equal(completeJan31.status, 200);
    assert.equal(completeJan31.json.event.status, 'completed');
    assert.ok(completeJan31.json.nextEvent, 'next monthly event should be created');
    assert.equal(completeJan31.json.nextEvent.eventDate, '2026-02-28');
    assert.equal(completeJan31.json.nextEvent.status, 'pending');
    assert.equal(completeJan31.json.nextEvent.amountClp, 250000);

    // Create a weekly supplier event and verify rollover (+7 days)
    const weeklyRes = await apiJson(baseUrl, '/api/calendar/events', {
      method: 'POST',
      body: {
        operatorId,
        title: 'Camión Coca-Cola',
        eventDate: '2026-03-04',
        eventType: 'supplier_delivery',
        supplierName: 'Coca-Cola',
        recurrence: 'weekly',
        recurrenceUntil: '2026-03-20',
      },
    });
    assert.equal(weeklyRes.status, 201);
    const weeklyId = weeklyRes.json.event.id;

    const completeWeekly = await apiJson(
      baseUrl,
      `/api/calendar/events/${weeklyId}/status`,
      {
        method: 'PATCH',
        body: { operatorId, status: 'completed' },
      }
    );
    assert.equal(completeWeekly.status, 200);
    assert.equal(completeWeekly.json.nextEvent.eventDate, '2026-03-11');

    // Update the next weekly event title
    const nextWeeklyId = completeWeekly.json.nextEvent.id;
    const updateRes = await apiJson(
      baseUrl,
      `/api/calendar/events/${nextWeeklyId}`,
      {
        method: 'PUT',
        body: {
          operatorId,
          title: 'Camión Coca-Cola (3 jabas)',
          eventDate: '2026-03-11',
          eventTime: '11:00',
          eventType: 'supplier_delivery',
          priority: 'important',
          notes: 'Revisar envases vacíos',
          amountClp: null,
          supplierName: 'Coca-Cola',
          fiadoCustomerId: null,
          recurrence: 'weekly',
          recurrenceUntil: '2026-03-20',
        },
      }
    );
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.json.event.title, 'Camión Coca-Cola (3 jabas)');
    assert.equal(updateRes.json.event.priority, 'important');

    // Upsert and then clear a day note
    const saveNote = await apiJson(
      baseUrl,
      '/api/calendar/day-notes/2026-03-11',
      {
        method: 'PUT',
        body: { operatorId, content: 'Faltan monedas de $100.' },
      }
    );
    assert.equal(saveNote.status, 200);
    assert.equal(saveNote.json.note.content, 'Faltan monedas de $100.');

    const monthRes = await apiJson(
      baseUrl,
      '/api/calendar/month?month=2026-03&includeActivity=true'
    );
    assert.equal(monthRes.status, 200);
    assert.equal(monthRes.json.month, '2026-03');
    assert.ok(monthRes.json.events.length >= 2);
    assert.equal(monthRes.json.dayNotes.length, 1);
    assert.equal(monthRes.json.dayNotes[0].noteDate, '2026-03-11');

    const clearNote = await apiJson(
      baseUrl,
      '/api/calendar/day-notes/2026-03-11',
      {
        method: 'PUT',
        body: { operatorId, content: '   ' },
      }
    );
    assert.equal(clearNote.status, 200);
    assert.equal(clearNote.json.note, null);

    // Bootstrap exposes calendarAlert summary
    const bootRes = await apiJson(baseUrl, '/api/bootstrap');
    assert.equal(bootRes.status, 200);
    assert.ok(bootRes.json.calendarAlert);
    assert.equal(typeof bootRes.json.calendarAlert.totalAttentionCount, 'number');

    // Delete cleans up event cleanly
    const delRes = await apiJson(baseUrl, `/api/calendar/events/${nextWeeklyId}`, {
      method: 'DELETE',
      body: { operatorId },
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.json.deletedId, nextWeeklyId);
  });

  it('supports multi-supplier directory CRUD, atomic rename propagation, smart orders, order->invoice reception with dueDate, and calendar sync', async () => {
    // 1. Create a new supplier profile
    const createSup = await apiJson(baseUrl, '/api/suppliers', {
      method: 'POST',
      body: {
        operatorId,
        name: 'Distribuidora Sur',
        category: 'dairy_cold',
        orderChannel: 'whatsapp',
        contactName: 'Pedro',
        phone: '+56 9 5555 1234',
        orderDays: ['mon', 'thu'],
        deliveryDays: ['tue', 'fri'],
        minOrderClp: 50000,
        paymentTerms: 'credit_15d',
        defaultSourceType: 'wholesale',
        isPinned: false,
        notes: 'Pedir antes de las 13:00',
      },
    });
    assert.equal(createSup.status, 201);
    const supId = createSup.json.supplier.id;
    assert.equal(createSup.json.supplier.minOrderClp, 50000);
    assert.deepEqual(createSup.json.supplier.orderDays, ['mon', 'thu']);

    // 2. Create a product linked to that supplier
    const prodRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Leche Entera 1 L Test',
        category: 'abarrotes',
        pricingMode: 'unit',
        salePriceClp: 1300,
        costClp: 950,
        supplierName: 'Distribuidora Sur',
        defaultPackSize: 12,
        minStockAmount: 10,
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(prodRes.status, 201);
    const prodId = prodRes.json.product.id;

    // 3. Rename supplier atomically and verify propagation to product
    const renameSup = await apiJson(baseUrl, `/api/suppliers/${supId}`, {
      method: 'PUT',
      body: {
        operatorId,
        name: 'Distribuidora Austral',
        category: 'dairy_cold',
        orderChannel: 'whatsapp',
        contactName: 'Pedro',
        phone: '+56 9 5555 1234',
        orderDays: ['mon', 'thu'],
        deliveryDays: ['tue', 'fri'],
        minOrderClp: 50000,
        paymentTerms: 'credit_15d',
        defaultSourceType: 'wholesale',
        isPinned: true,
        notes: 'Pedir antes de las 13:00',
      },
    });
    assert.equal(renameSup.status, 200);
    assert.equal(renameSup.json.renamedFrom, 'Distribuidora Sur');

    const prodAfterRename = await apiJson(baseUrl, `/api/products/${prodId}`);
    assert.equal(prodAfterRename.json.product.supplierName, 'Distribuidora Austral');

    // 4. Smart order suggestions should flag low-stock product
    const sugRes = await apiJson(
      baseUrl,
      '/api/supplier-orders/suggestions?supplier=Distribuidora%20Austral&targetDays=7'
    );
    assert.equal(sugRes.status, 200);
    const lecheSug = sugRes.json.items.find((i) => i.productId === prodId);
    assert.ok(lecheSug, 'Product should appear in suggestions');
    assert.equal(lecheSug.needsRestock, true);
    assert.equal(lecheSug.suggestedPacks, 1);

    // 5. Create a sent supplier order expected on 2026-04-15
    const ordRes = await apiJson(baseUrl, '/api/supplier-orders', {
      method: 'POST',
      body: {
        operatorId,
        supplierId: supId,
        supplierName: 'Distribuidora Austral',
        status: 'sent',
        orderChannel: 'whatsapp',
        expectedDeliveryDate: '2026-04-15',
        notes: 'Dejar en bodega',
        items: [
          {
            productId: prodId,
            packsCount: 2,
            unitsPerPack: 12,
            requestedQuantity: 24,
            requestedGrams: null,
            estimatedUnitCostClp: 950,
            estimatedLineTotalClp: 22800,
            note: null,
          },
        ],
      },
    });
    assert.equal(ordRes.status, 201);
    const orderId = ordRes.json.order.id;
    assert.equal(ordRes.json.order.status, 'sent');
    assert.equal(ordRes.json.order.minOrderClpSnapshot, 50000);

    // 6. Calendar month view surfaces expected delivery live
    const calBefore = await apiJson(
      baseUrl,
      '/api/calendar/month?month=2026-04&includeActivity=false'
    );
    assert.equal(calBefore.status, 200);
    assert.ok(
      calBefore.json.expectedDeliveries.some((d) => d.orderId === orderId),
      'Expected delivery should appear in calendar month'
    );

    // 7. Receive that order via POST /api/purchases/batch with dueDate -> marks order received atomically
    const receiveRes = await apiJson(baseUrl, '/api/purchases/batch', {
      method: 'POST',
      body: {
        operatorId,
        sourceType: 'wholesale',
        supplierName: 'Distribuidora Austral',
        documentType: 'factura',
        invoiceNumber: '900123',
        paymentStatus: 'pending',
        paymentMethod: 'credit',
        dueDate: '2026-04-30',
        sourceOrderId: orderId,
        note: 'Llegó completo',
        items: [
          {
            productId: prodId,
            packs: 2,
            unitsPerPack: 12,
            packCostClp: 11400,
            updateProductCost: true,
          },
        ],
      },
    });
    assert.equal(receiveRes.status, 201);
    assert.equal(receiveRes.json.dueDate, '2026-04-30');
    assert.equal(receiveRes.json.sourceOrderId, orderId);

    // Order is now 'received' and cannot be received twice (409)
    const ordList = await apiJson(
      baseUrl,
      '/api/supplier-orders?status=received'
    );
    assert.ok(ordList.json.orders.some((o) => o.id === orderId));

    const dupReceive = await apiJson(baseUrl, '/api/purchases/batch', {
      method: 'POST',
      body: {
        operatorId,
        sourceType: 'wholesale',
        supplierName: 'Distribuidora Austral',
        sourceOrderId: orderId,
        items: [
          { productId: prodId, packs: 1, unitsPerPack: 12, packCostClp: 11400 },
        ],
      },
    });
    assert.equal(dupReceive.status, 409);

    // 8. Calendar month view surfaces the pending invoice due date live
    const calAfter = await apiJson(
      baseUrl,
      '/api/calendar/month?month=2026-04&includeActivity=false'
    );
    assert.equal(calAfter.status, 200);
    assert.ok(
      calAfter.json.dueInvoices.some((inv) => inv.invoiceNumber === '900123'),
      'Due invoice should appear in calendar month'
    );
    assert.equal(
      calAfter.json.expectedDeliveries.some((d) => d.orderId === orderId),
      false,
      'Received order should no longer appear as pending delivery'
    );
  });

  it('supports smart barcode lookup (case-insensitive & UPC-A/EAN-13) and audited barcode binding', async () => {
    const createA = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Galleta Importada Test',
        barcode: '012345678905', // 12-digit UPC-A
        category: 'abarrotes',
        pricingMode: 'unit',
        salePriceClp: 1500,
        costClp: 900,
        active: true,
        operatorId,
      },
    });
    assert.equal(createA.status, 201);
    const prodA = createA.json.product;

    const createB = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Bebida Sin Codigo Test',
        barcode: null,
        category: 'bebidas',
        pricingMode: 'unit',
        salePriceClp: 1200,
        costClp: 700,
        active: true,
        operatorId,
      },
    });
    assert.equal(createB.status, 201);
    const prodB = createB.json.product;

    // 12-digit UPC-A found via 13-digit EAN-13 with leading zero
    const byEan13 = await apiJson(
      baseUrl,
      '/api/products/barcode/0012345678905'
    );
    assert.equal(byEan13.status, 200);
    assert.equal(byEan13.json.product.id, prodA.id);

    // Bind alphanumeric barcode to product B
    const missingOp = await apiJson(
      baseUrl,
      `/api/products/${prodB.id}/barcode`,
      {
        method: 'PATCH',
        body: { barcode: 'SKU-AbC-99' },
      }
    );
    assert.equal(missingOp.status, 400);

    const bindB = await apiJson(
      baseUrl,
      `/api/products/${prodB.id}/barcode`,
      {
        method: 'PATCH',
        body: { operatorId, barcode: 'SKU-AbC-99' },
      }
    );
    assert.equal(bindB.status, 200);
    assert.equal(bindB.json.product.barcode, 'SKU-AbC-99');
    assert.equal(bindB.json.product.updatedByOperatorId, operatorId);

    // Case-insensitive lookup works
    const byLower = await apiJson(baseUrl, '/api/products/barcode/sku-abc-99');
    assert.equal(byLower.status, 200);
    assert.equal(byLower.json.product.id, prodB.id);

    // Duplicate conflict rejected case-insensitively with 409
    const dupConflict = await apiJson(
      baseUrl,
      `/api/products/${prodA.id}/barcode`,
      {
        method: 'PATCH',
        body: { operatorId, barcode: 'sku-abc-99' },
      }
    );
    assert.equal(dupConflict.status, 409);

    // Clearing barcode with null succeeds
    const clearB = await apiJson(
      baseUrl,
      `/api/products/${prodB.id}/barcode`,
      {
        method: 'PATCH',
        body: { operatorId, barcode: null },
      }
    );
    assert.equal(clearB.status, 200);
    assert.equal(clearB.json.product.barcode, null);

    // Now lookup returns 404
    const notFound = await apiJson(baseUrl, '/api/products/barcode/SKU-AbC-99');
    assert.equal(notFound.status, 404);
  });

  it('supports transfer/card/mixed payments, audited voids, cash movements, shift handovers, expiry alerts, and today pulse', async () => {
    const todayIso = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Santiago',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

    // Create a perishable product expiring today
    const prodRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Yogurt Frutilla Ops Test',
        barcode: null,
        category: 'abarrotes',
        pricingMode: 'unit',
        salePriceClp: 1000,
        costClp: 600,
        initialStockAmount: 10,
        nextExpiryDate: todayIso,
        expiryAlertDays: 5,
        active: true,
        operatorId,
      },
    });
    assert.equal(prodRes.status, 201);
    const prod = prodRes.json.product;
    assert.equal(prod.nextExpiryDate, todayIso);
    assert.equal(prod.expiryAlertDays, 5);

    // Create fiado customer for mixed checkout + void test
    const custRes = await apiJson(baseUrl, '/api/fiado/customers', {
      method: 'POST',
      body: {
        operatorId,
        name: 'Vecino Ops Mixto',
        creditLimitClp: 5000,
      },
    });
    assert.equal(custRes.status, 201);
    const custId = custRes.json.customer.id;

    // 1. Transfer checkout
    const trfRes = await apiJson(baseUrl, '/api/sales/checkout', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'transfer',
        items: [{ productId: prod.id, quantity: 1 }],
      },
    });
    assert.equal(trfRes.status, 201);
    assert.equal(trfRes.json.sales[0].transferAmountClp, 1000);
    assert.equal(trfRes.json.sales[0].cashAmountClp, 0);

    // 2. Mixed checkout (cash $1000 + fiado $1000 = $2000)
    const mixRes = await apiJson(baseUrl, '/api/sales/checkout', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'mixed',
        customerId: custId,
        paymentBreakdown: { cashClp: 1000, fiadoClp: 1000 },
        items: [{ productId: prod.id, quantity: 2 }],
      },
    });
    assert.equal(mixRes.status, 201);
    assert.equal(mixRes.json.sales[0].cashAmountClp, 1000);
    assert.equal(mixRes.json.sales[0].fiadoAmountClp, 1000);
    assert.equal(mixRes.json.customer.currentBalanceClp, 1000);
    const mixCheckoutId = mixRes.json.sales[0].checkoutId;

    // 3. Earlier test in this suite already closed today's cash register, so voiding a sale on
    //    a closed business day MUST be blocked with 409 Conflict (preserving closed day integrity).
    const closedDayVoid = await apiJson(baseUrl, '/api/sales/void', {
      method: 'POST',
      body: {
        operatorId,
        checkoutId: mixCheckoutId,
        reason: 'Intento tras cierre',
      },
    });
    assert.equal(closedDayVoid.status, 409);
    assert.match(closedDayVoid.json.message, /caja cerrada/i);

    // 4. Cash movements (sencillo in + expense cash + expense transfer)
    const inRes = await apiJson(baseUrl, '/api/cash-movements', {
      method: 'POST',
      body: {
        operatorId,
        movementType: 'cash_in',
        category: 'sencillo',
        amountClp: 5000,
        description: 'Sencillo monedas mañana',
      },
    });
    assert.equal(inRes.status, 201);

    const expCashRes = await apiJson(baseUrl, '/api/cash-movements', {
      method: 'POST',
      body: {
        operatorId,
        movementType: 'expense',
        category: 'bolsas_insumos',
        paymentMethod: 'cash',
        amountClp: 2000,
        description: 'Bolsas camiseta',
      },
    });
    assert.equal(expCashRes.status, 201);

    const expTrfRes = await apiJson(baseUrl, '/api/cash-movements', {
      method: 'POST',
      body: {
        operatorId,
        movementType: 'expense',
        category: 'luz_agua_gas',
        paymentMethod: 'transfer',
        amountClp: 15000,
        description: 'Cuenta de luz',
      },
    });
    assert.equal(expTrfRes.status, 201);

    // 5. Shift handover
    const handRes = await apiJson(baseUrl, '/api/shift-handovers', {
      method: 'POST',
      body: {
        operatorId,
        openingCashClp: 0,
        countedCashClp: 3000,
        note: 'Cambio de turno mediodia',
      },
    });
    assert.equal(handRes.status, 201);

    // 6. Today Pulse reflects everything cleanly
    const pulseRes = await apiJson(baseUrl, '/api/reports/today-pulse');
    assert.equal(pulseRes.status, 200);
    assert.ok(pulseRes.json.today.expensesTotalClp >= 17000);
    assert.ok(
      pulseRes.json.commitments.expiringProducts.some((p) => p.productId === prod.id)
    );
    assert.ok(pulseRes.json.today.latestHandover !== null);

    // 7. Calendar month surfaces expiring perishable product
    const calMonth = todayIso.slice(0, 7);
    const calRes = await apiJson(
      baseUrl,
      `/api/calendar/month?month=${calMonth}&includeActivity=false`
    );
    assert.equal(calRes.status, 200);
    assert.ok(
      calRes.json.expiringProducts.some((p) => p.productId === prod.id),
      'Expiring product should appear in calendar month'
    );
  });

  it('supports dual-selling API endpoints, matchedAs barcode lookup, target=pack patch, PIN-protected pack price updates, and preserving omitted pack fields', async () => {
    const dualRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Nescafé Cappuccino API',
        barcode: '7802900888801',
        packBarcode: '7802900888891',
        packSalePriceClp: 3200,
        packLabel: 'Caja',
        category: 'abarrotes',
        pricingMode: 'unit',
        salePriceClp: 350,
        costClp: 220,
        defaultPackSize: 10,
        initialStockAmount: 20,
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(dualRes.status, 201);
    const dualProd = dualRes.json.product;
    assert.equal(dualProd.packBarcode, '7802900888891');
    assert.equal(dualProd.packSalePriceClp, 3200);
    assert.equal(dualProd.packLabel, 'Caja');

    // Barcode lookup distinguishes unit vs pack
    const unitLookup = await apiJson(
      baseUrl,
      '/api/products/barcode/7802900888801'
    );
    assert.equal(unitLookup.status, 200);
    assert.equal(unitLookup.json.matchedAs, 'unit');
    assert.equal(unitLookup.json.product.id, dualProd.id);

    const packLookup = await apiJson(
      baseUrl,
      '/api/products/barcode/7802900888891'
    );
    assert.equal(packLookup.status, 200);
    assert.equal(packLookup.json.matchedAs, 'pack');
    assert.equal(packLookup.json.product.id, dualProd.id);

    // Changing packSalePriceClp without operatorId returns 401
    const noPinPackPrice = await apiJson(
      baseUrl,
      `/api/products/${dualProd.id}`,
      {
        method: 'PUT',
        body: {
          name: dualProd.name,
          barcode: dualProd.barcode,
          packSalePriceClp: 3400,
          category: dualProd.category,
          pricingMode: 'unit',
          salePriceClp: 350,
          costClp: 220,
          defaultPackSize: 10,
          active: true,
        },
      }
    );
    assert.equal(noPinPackPrice.status, 401);

    // Omitting pack fields on PUT preserves them
    const omitPackRes = await apiJson(
      baseUrl,
      `/api/products/${dualProd.id}`,
      {
        method: 'PUT',
        body: {
          name: 'Nescafé Cappuccino API Editado',
          barcode: dualProd.barcode,
          category: dualProd.category,
          pricingMode: 'unit',
          salePriceClp: 350,
          costClp: 220,
          defaultPackSize: 10,
          active: true,
        },
      }
    );
    assert.equal(omitPackRes.status, 200);
    assert.equal(omitPackRes.json.product.packBarcode, '7802900888891');
    assert.equal(omitPackRes.json.product.packSalePriceClp, 3200);
    assert.equal(omitPackRes.json.product.packLabel, 'Caja');

    // PATCH barcode with target='pack' rejects same-product unit barcode (400)
    const selfConflictPatch = await apiJson(
      baseUrl,
      `/api/products/${dualProd.id}/barcode`,
      {
        method: 'PATCH',
        body: {
          operatorId,
          barcode: dualProd.barcode,
          target: 'pack',
        },
      }
    );
    assert.equal(selfConflictPatch.status, 400);

    // PATCH barcode with target='pack' rejects another product's barcode (409)
    const otherProdRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Otro Producto Dual API',
        barcode: '7802900888777',
        category: 'abarrotes',
        pricingMode: 'unit',
        salePriceClp: 500,
        costClp: 300,
        quickAccess: false,
        active: true,
        operatorId,
      },
    });
    assert.equal(otherProdRes.status, 201);
    const crossConflictPatch = await apiJson(
      baseUrl,
      `/api/products/${dualProd.id}/barcode`,
      {
        method: 'PATCH',
        body: {
          operatorId,
          barcode: otherProdRes.json.product.barcode,
          target: 'pack',
        },
      }
    );
    assert.equal(crossConflictPatch.status, 409);

    // PATCH barcode with target='pack' updates and clears cleanly
    const updatePackBarcode = await apiJson(
      baseUrl,
      `/api/products/${dualProd.id}/barcode`,
      {
        method: 'PATCH',
        body: {
          operatorId,
          barcode: '7802900888899',
          target: 'pack',
        },
      }
    );
    assert.equal(updatePackBarcode.status, 200);
    assert.equal(updatePackBarcode.json.product.packBarcode, '7802900888899');

    const clearPackBarcode = await apiJson(
      baseUrl,
      `/api/products/${dualProd.id}/barcode`,
      {
        method: 'PATCH',
        body: {
          operatorId,
          barcode: null,
          target: 'pack',
        },
      }
    );
    assert.equal(clearPackBarcode.status, 200);
    assert.equal(clearPackBarcode.json.product.packBarcode, null);
  });

  it('supports Feria batch purchases with prorated shipping and mixed produce + grocery checkouts', async () => {
    const tomateRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Tomates Feria API',
        category: 'verduras',
        pricingMode: 'weight_g',
        salePriceClp: 1500,
        costClp: 900,
        supplierName: 'Feria / Lo Valledor',
        quickAccess: true,
        active: true,
        operatorId,
      },
    });
    assert.equal(tomateRes.status, 201);
    const tomateId = tomateRes.json.product.id;

    const paltaRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Paltas Feria API',
        category: 'frutas',
        pricingMode: 'weight_g',
        salePriceClp: 3800,
        costClp: 2400,
        supplierName: 'Feria / Lo Valledor',
        quickAccess: true,
        active: true,
        operatorId,
      },
    });
    assert.equal(paltaRes.status, 201);
    const paltaId = paltaRes.json.product.id;

    const lechugaRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Lechuga Feria API',
        category: 'verduras',
        pricingMode: 'unit',
        salePriceClp: 1000,
        costClp: 500,
        supplierName: 'Feria / Lo Valledor',
        quickAccess: true,
        active: true,
        operatorId,
      },
    });
    assert.equal(lechugaRes.status, 201);
    const lechugaId = lechugaRes.json.product.id;

    const cilantroRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Cilantro Feria API',
        category: 'verduras',
        pricingMode: 'bundle',
        salePriceClp: 600,
        costClp: 250,
        supplierName: 'Feria / Lo Valledor',
        quickAccess: true,
        active: true,
        operatorId,
      },
    });
    assert.equal(cilantroRes.status, 201);
    const cilantroId = cilantroRes.json.product.id;

    // 1. Atomic Feria batch purchase mixing weight_g + unit + bundle with prorated shipping
    const feriaBatch = await apiJson(baseUrl, '/api/purchases/batch', {
      method: 'POST',
      body: {
        operatorId,
        sourceType: 'feria',
        supplierName: 'Feria / Lo Valledor',
        documentType: 'none',
        paymentStatus: 'paid',
        paymentMethod: 'cash',
        updateProductCost: true,
        shippingCostClp: 4000,
        prorateShippingIntoCost: true,
        note: 'Lo Valledor martes',
        items: [
          {
            productId: tomateId,
            grams: 20000,
            totalCostClp: 18000,
            updateProductCost: true,
            newSalePriceClp: 1800,
          },
          {
            productId: lechugaId,
            quantity: 20,
            totalCostClp: 12000,
            updateProductCost: true,
            newSalePriceClp: 1200,
          },
          {
            productId: cilantroId,
            quantity: 10,
            totalCostClp: 3000,
            updateProductCost: true,
            newSalePriceClp: 700,
          },
        ],
      },
    });
    assert.equal(feriaBatch.status, 201);
    assert.equal(feriaBatch.json.itemCount, 3);
    assert.equal(feriaBatch.json.shippingTotalClp, 4000);
    assert.equal(feriaBatch.json.grandTotalClp, 37000);

    const tomateAfter = feriaBatch.json.updatedProducts.find(
      (p) => p.id === tomateId
    );
    const lechugaAfter = feriaBatch.json.updatedProducts.find(
      (p) => p.id === lechugaId
    );
    const cilantroAfter = feriaBatch.json.updatedProducts.find(
      (p) => p.id === cilantroId
    );
    assert.equal(tomateAfter.stockAmount, 20000);
    assert.equal(tomateAfter.salePriceClp, 1800);
    assert.ok(tomateAfter.costClp > 900); // includes prorated shipping
    assert.equal(lechugaAfter.stockAmount, 20);
    assert.equal(lechugaAfter.salePriceClp, 1200);
    assert.equal(cilantroAfter.stockAmount, 10);
    assert.equal(cilantroAfter.salePriceClp, 700);

    // 2. Single atomic checkout mixing barcoded grocery + pan + weighted (grams) + weighted (reverse_clp) + unit produce + bundle produce + quick produce misc
    const groceryRes = await apiJson(baseUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Fideos Feria Test 400g',
        barcode: '7809998887771',
        category: 'abarrotes',
        pricingMode: 'unit',
        salePriceClp: 1100,
        costClp: 750,
        initialStockAmount: 5,
        active: true,
        operatorId,
      },
    });
    assert.equal(groceryRes.status, 201);
    const groceryId = groceryRes.json.product.id;

    const mixedCheckout = await apiJson(baseUrl, '/api/sales/checkout', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'cash',
        items: [
          { productId: groceryId, quantity: 2 }, // $2.200
          { productId: tomateId, grams: 640 }, // 640g * 1800/1000 = 1152 -> $1.150 (Ley de Redondeo)
          { productId: paltaId, requestedClp: 2000 }, // exact $2.000, inferred grams = round(2000*1000/3800) = 526g
          { productId: lechugaId, quantity: 1 }, // $1.200
          { productId: cilantroId, quantity: 2 }, // $1.400
          {
            isMisc: true,
            amountClp: 850,
            miscDescription: 'Verduras / Frutas (balanza)',
          }, // $850
        ],
      },
    });
    assert.equal(mixedCheckout.status, 201);
    assert.equal(mixedCheckout.json.itemCount, 6);
    assert.equal(
      mixedCheckout.json.totalClp,
      2200 + 1150 + 2000 + 1200 + 1400 + 850
    );

    const stockById = new Map(
      mixedCheckout.json.updatedProductStocks.map((s) => [
        s.productId,
        s.stockAmount,
      ])
    );
    assert.equal(stockById.get(groceryId), 3);
    assert.equal(stockById.get(tomateId), 19360);
    assert.equal(stockById.get(paltaId), -526);
    assert.equal(stockById.get(lechugaId), 19);
    assert.equal(stockById.get(cilantroId), 8);

    // 3. Physical balance exact_scale checkout: sends BOTH exact grams (640g) AND exact CLP ($1.100)
    const exactScaleRes = await apiJson(baseUrl, '/api/sales/checkout', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'cash',
        items: [
          {
            productId: tomateId,
            grams: 640,
            requestedClp: 1100,
          },
        ],
      },
    });
    assert.equal(exactScaleRes.status, 201);
    assert.equal(exactScaleRes.json.sales[0].grams, 640);
    assert.equal(exactScaleRes.json.sales[0].totalClp, 1100);
    assert.equal(exactScaleRes.json.updatedProductStocks[0].stockAmount, 18720);

    // 4. Combining quantity + grams must still be rejected with 400
    const badComboRes = await apiJson(baseUrl, '/api/sales/checkout', {
      method: 'POST',
      body: {
        operatorId,
        paymentMethod: 'cash',
        items: [{ productId: tomateId, quantity: 1, grams: 500 }],
      },
    });
    assert.equal(badComboRes.status, 400);
  });

  it('returns clean HTTP 413 JSON for oversized payloads without resetting the socket', async () => {
    const hugeNote = 'x'.repeat(80 * 1024);
    const res = await apiJson(baseUrl, '/api/fiado/customers', {
      method: 'POST',
      body: { operatorId, name: 'Prueba', nicknameOrNote: hugeNote },
    });
    assert.equal(res.status, 413);
    assert.equal(res.json.status, 'error');
  });

  it('protects POST /api/system/shutdown with token and exits cleanly on valid token', async () => {
    const noToken = await apiJson(baseUrl, '/api/system/shutdown', {
      method: 'POST',
    });
    assert.equal(noToken.status, 403);

    const wrongToken = await apiJson(baseUrl, '/api/system/shutdown', {
      method: 'POST',
      headers: { 'X-Shutdown-Token': 'invalid-token-value' },
    });
    assert.equal(wrongToken.status, 403);

    const exitPromise = new Promise((resolveExit) => {
      serverProc.once('exit', (code, signal) => resolveExit({ code, signal }));
    });

    const validShutdown = await apiJson(baseUrl, '/api/system/shutdown', {
      method: 'POST',
      headers: { 'X-Shutdown-Token': shutdownToken },
    });
    assert.equal(validShutdown.status, 200);
    assert.equal(validShutdown.json.status, 'ok');

    const { code } = await exitPromise;
    assert.equal(code, 0, `Expected clean exit 0, got ${code}\n${serverLogs}`);
    assert.equal(
      existsSync(runtimePath),
      false,
      'server-runtime.json should be cleaned up on shutdown'
    );
  });
});
