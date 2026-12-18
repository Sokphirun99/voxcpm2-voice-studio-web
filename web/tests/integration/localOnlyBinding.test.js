import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const WEB_ROOT = new URL('../../', import.meta.url);

test('Vite dev server defaults to loopback and keeps an explicit container-host override', async () => {
  const originalHost = process.env.VITE_HOST;
  try {
    delete process.env.VITE_HOST;
    const defaultConfig = (await import(new URL(`../../vite.config.js?bind-test=default-${Date.now()}`, import.meta.url))).default;
    assert.equal(defaultConfig.server.host, '127.0.0.1');

    process.env.VITE_HOST = '0.0.0.0';
    const containerConfig = (await import(new URL(`../../vite.config.js?bind-test=container-${Date.now()}`, import.meta.url))).default;
    assert.equal(containerConfig.server.host, '0.0.0.0');
  } finally {
    if (originalHost === undefined) delete process.env.VITE_HOST;
    else process.env.VITE_HOST = originalHost;
  }
});

test('Compose publishes the UI on loopback by default while dev Vite binds inside its container', async () => {
  const [devCompose, prodCompose] = await Promise.all([
    readFile(new URL('compose.yaml', WEB_ROOT), 'utf8'),
    readFile(new URL('compose.prod.yaml', WEB_ROOT), 'utf8'),
  ]);

  assert.match(devCompose, /VOICE_STUDIO_BIND:-127\.0\.0\.1/);
  assert.match(prodCompose, /VOICE_STUDIO_BIND:-127\.0\.0\.1/);
  assert.match(devCompose, /VITE_HOST:\s*0\.0\.0\.0/);
});

test('Compose maps host.docker.internal so Linux Docker can reach the local engine and media services', async () => {
  const [devCompose, prodCompose] = await Promise.all([
    readFile(new URL('compose.yaml', WEB_ROOT), 'utf8'),
    readFile(new URL('compose.prod.yaml', WEB_ROOT), 'utf8'),
  ]);
  const hostGatewayPattern = /extra_hosts:\s*\n\s*- "host\.docker\.internal:host-gateway"/;
  assert.match(devCompose, hostGatewayPattern);
  assert.match(prodCompose, hostGatewayPattern);
});
