import http from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { createApp } from '../server/app';
import { getDb, resetDbInstanceForTests } from '../server/db';

let server: http.Server;
let baseUrl: string;
let testDb: Database.Database;
let adminToken = '';
let viewerToken = '';

async function reqJson(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; data: Record<string, unknown> }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

beforeAll(async () => {
  testDb = getDb(':memory:');
  resetDbInstanceForTests(testDb);
  const app = createApp(testDb);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  testDb.close();
  resetDbInstanceForTests(null);
});

describe('RoadGuard Backend API & RBAC Integration Tests', () => {
  it('exposes health endpoint and reports needsFirstAdminSetup on empty DB', async () => {
    const health = await reqJson('/api/health');
    expect(health.status).toBe(200);
    expect(health.data.status).toBe('ok');

    const status = await reqJson('/api/auth/status');
    expect(status.status).toBe(200);
    expect(status.data.needsFirstAdminSetup).toBe(true);
  });

  it('rejects unauthenticated access to protected endpoints', async () => {
    const res = await reqJson('/api/dashboard/metrics');
    expect(res.status).toBe(401);
  });

  it('registers first user as Admin, rejects self-assigned Admin for second user, and creates Viewer', async () => {
    const regAdmin = await reqJson('/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Chief Engineer',
        email: 'admin@roadguard.test',
        password: 'Password123',
        organization: 'DOT',
      },
    });
    expect(regAdmin.status).toBe(201);
    expect((regAdmin.data.user as { role: string }).role).toBe('Admin');
    adminToken = String(regAdmin.data.token);

    // Second user attempting to claim Admin should be rejected (403)
    const escalated = await reqJson('/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Unauthorized Admin',
        email: 'bad@roadguard.test',
        password: 'Password123',
        role: 'Admin',
      },
    });
    expect(escalated.status).toBe(403);

    // Second user registering as Viewer succeeds
    const regViewer = await reqJson('/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Public Auditor',
        email: 'viewer@roadguard.test',
        password: 'Password123',
        role: 'Viewer',
      },
    });
    expect(regViewer.status).toBe(201);
    expect((regViewer.data.user as { role: string }).role).toBe('Viewer');
    viewerToken = String(regViewer.data.token);
  });

  it('enforces RBAC: blocks Viewer from mutations while allowing read-only metrics', async () => {
    const viewerMetrics = await reqJson('/api/dashboard/metrics', { token: viewerToken });
    expect(viewerMetrics.status).toBe(200);
    expect(viewerMetrics.data.totalInspections).toBe(0);

    const viewerSegCreate = await reqJson('/api/segments', {
      method: 'POST',
      token: viewerToken,
      body: { segmentCode: 'V-1', name: 'Blocked Segment', corridor: 'C1' },
    });
    expect(viewerSegCreate.status).toBe(403);
  });

  it('rejects invalid non-image uploads via magic bytes and saves valid demo inspection without inventing GPS', async () => {
    const badForm = new FormData();
    badForm.append('file', new Blob(['not-an-image'], { type: 'image/jpeg' }), 'fake.jpg');
    const badRes = await fetch(`${baseUrl}/api/inspections/analyze-image`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: badForm,
    });
    expect(badRes.status).toBe(400);

    // Valid minimal JPEG bytes in explicit demo mode (no external network needed in unit test)
    const validJpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]);
    const okForm = new FormData();
    okForm.append('file', new Blob([validJpegBytes], { type: 'image/jpeg' }), 'test_pothole.jpg');
    okForm.append('forceDemo', 'true');
    okForm.append('saveInspection', 'true');
    okForm.append('reviewerNotes', '=HYPERLINK("http://evil.example")');

    const okRes = await fetch(`${baseUrl}/api/inspections/analyze-image`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: okForm,
    });
    expect(okRes.status).toBe(200);
    const payload = (await okRes.json()) as {
      detectionMode: string;
      savedInspection: { id: string; location: { latitude: number | null } };
    };
    expect(payload.detectionMode).toBe('demo_fallback');
    expect(payload.savedInspection.location.latitude).toBeNull();

    // GIS Map must NOT fabricate GPS for that unmapped inspection
    const mapRes = await reqJson('/api/map/incidents', { token: adminToken });
    expect(mapRes.status).toBe(200);
    expect((mapRes.data.incidents as unknown[]).length).toBe(0);
    expect(mapRes.data.unmappedCount).toBe(1);

    // CSV Export neutralizes formula injection in reviewer notes
    const csvRes = await fetch(`${baseUrl}/api/reports/export.csv`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain("'=HYPERLINK");

    // Assign GPS coordinates + street/municipality names via PATCH and verify GIS map plots it
    const patchLoc = await reqJson(`/api/inspections/${payload.savedInspection.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: {
        latitude: 16.506174,
        longitude: 80.648015,
        coordinateSource: 'map_picker',
        addressLabel: 'MG Road',
        municipality: 'Vijayawada',
      },
    });
    expect(patchLoc.status).toBe(200);

    const mappedRes = await reqJson('/api/map/incidents', { token: adminToken });
    expect(mappedRes.status).toBe(200);
    const incidents = mappedRes.data.incidents as Array<{
      location: { latitude: number; longitude: number; addressLabel: string; municipality: string; coordinateSource: string };
    }>;
    expect(incidents.length).toBe(1);
    expect(incidents[0].location.addressLabel).toBe('MG Road');
    expect(incidents[0].location.municipality).toBe('Vijayawada');
    expect(incidents[0].location.coordinateSource).toBe('map_picker');
    expect(mappedRes.data.unmappedCount).toBe(0);

    // Geocode endpoints validate inputs
    const badSearch = await reqJson('/api/geocode/search?q=a', { token: adminToken });
    expect(badSearch.status).toBe(400);
    const badRev = await reqJson('/api/geocode/reverse?lat=999&lon=0', { token: adminToken });
    expect(badRev.status).toBe(400);
  });

  it('supports work-order creation, status transitions, and token revocation on logout', async () => {
    const createWo = await reqJson('/api/work-orders', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'Emergency Patch',
        severity: 'High',
        assignedTo: 'Crew Alpha',
      },
    });
    expect(createWo.status).toBe(201);
    const woId = (createWo.data.workOrder as { id: string }).id;

    const patchWo = await reqJson(`/api/work-orders/${woId}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'Resolved', notes: 'Patched and compacted.' },
    });
    expect(patchWo.status).toBe(200);

    const logout = await reqJson('/api/auth/logout', { method: 'POST', token: viewerToken });
    expect(logout.status).toBe(200);

    const afterLogout = await reqJson('/api/auth/me', { token: viewerToken });
    expect(afterLogout.status).toBe(401);
  });
});
