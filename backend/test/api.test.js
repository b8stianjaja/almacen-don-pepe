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

    // 2. Neighbor WITH fiado_ledger history archives cleanly and disappears from directory & ledger access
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
