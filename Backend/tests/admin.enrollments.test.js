/**
 * DELETE /api/admin/users/:id/enrollments[/:routeId]
 *
 * Se prueba por HTTP con el router real para cubrir también la autorización.
 * BD SQLite temporal; no toca servicios reales.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'esfot-enroll-'));
process.env.TURSO_DATABASE_URL = pathToFileURL(path.join(dir, 'test.db')).href;
process.env.TURSO_AUTH_TOKEN = '';
process.env.JWT_SECRET = 'secreto-solo-para-pruebas';

const { default: express } = await import('express');
const { default: jwt } = await import('jsonwebtoken');
const { turso } = await import('../src/config/turso.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { default: adminRoutes } = await import('../src/routes/admin.routes.js');

let server;
let base;
let admin;
let ana;
let luis;
let rutaA;
let rutaB;

const insert = async (sql, args) => Number((await turso.execute({ sql, args })).lastInsertRowid);

const crearUsuario = (email, uniqueId) => insert(
  `INSERT INTO User (name, email, password, uniqueId, xp, level, isVerified, isActive) VALUES (?,?,?,?,150,2,1,1)`,
  ['Usuario', email, 'hash', uniqueId]
);

const contar = async (tabla, userId) => Number(
  (await turso.execute({ sql: `SELECT COUNT(*) AS n FROM ${tabla} WHERE userId = ?`, args: [userId] })).rows[0].n
);

// El middleware lee los roles de la BD, no del token.
const darRol = async (userId, rol) => {
  await turso.execute({ sql: `INSERT OR IGNORE INTO Role (name) VALUES (?)`, args: [rol] });
  await turso.execute({
    sql: `INSERT INTO UserRole (userId, roleId) SELECT ?, id FROM Role WHERE name = ?`,
    args: [userId, rol]
  });
};

const del = async (url, como = admin) => {
  const headers = como
    ? { Authorization: `Bearer ${jwt.sign({ id: como }, process.env.JWT_SECRET)}` }
    : {};
  const res = await fetch(base + url, { method: 'DELETE', headers });
  return { status: res.status, body: await res.json() };
};

beforeAll(async () => {
  await runMigrations();
  const app = express();
  app.use('/api/admin', adminRoutes);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}/api/admin`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  turso.close();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows puede retener el archivo */ }
});

beforeEach(async () => {
  await turso.batch(
    ['ModuleProgress', 'Enrollment', 'Module', 'LearningRoute', 'UserRole', 'User'].map((t) => `DELETE FROM ${t}`),
    'write'
  );
  admin = await crearUsuario('admin@example.com', '333333333');
  ana = await crearUsuario('ana@example.com', '111111111');
  luis = await crearUsuario('luis@example.com', '222222222');
  await darRol(admin, 'ADMIN');
  await darRol(ana, 'STUDENT');
  const rutas = [];
  for (const title of ['A', 'B']) {
    const ruta = await insert(`INSERT INTO LearningRoute (title, authorId) VALUES (?, ?)`, [title, ana]);
    const modulo = await insert(`INSERT INTO Module (title, position, routeId) VALUES (?, 1, ?)`, [title, ruta]);
    for (const user of [ana, luis]) {
      await insert(`INSERT INTO Enrollment (userId, learningRouteId) VALUES (?, ?)`, [user, ruta]);
      await insert(`INSERT INTO ModuleProgress (userId, moduleId, isPassed) VALUES (?, ?, 1)`, [user, modulo]);
    }
    rutas.push(ruta);
  }
  [rutaA, rutaB] = rutas;
});

describe('DELETE /admin/users/:id/enrollments/:routeId', () => {
  test('borra solo esa ruta y solo la de ese estudiante', async () => {
    const r = await del(`/users/${ana}/enrollments/${rutaA}`);
    expect(r).toEqual({ status: 200, body: { message: 'Inscripción eliminada correctamente' } });

    const quedan = await turso.execute({ sql: `SELECT learningRouteId AS id FROM Enrollment WHERE userId = ?`, args: [ana] });
    expect(quedan.rows.map((x) => Number(x.id))).toEqual([rutaB]);
    expect(await contar('ModuleProgress', ana)).toBe(1);
    expect(await contar('Enrollment', luis)).toBe(2);
    expect(await contar('ModuleProgress', luis)).toBe(2);

    const rutas = await turso.execute('SELECT COUNT(*) AS n FROM LearningRoute');
    expect(Number(rutas.rows[0].n)).toBe(2);
    const user = await turso.execute({ sql: `SELECT xp, level FROM User WHERE id = ?`, args: [ana] });
    expect(user.rows[0]).toMatchObject({ xp: 150, level: 2 });
  });

  test('responde 404 si no está inscrito y 400 si la ruta no es válida', async () => {
    expect((await del(`/users/${ana}/enrollments/999999`)).status).toBe(404);
    expect((await del(`/users/${ana}/enrollments/abc`)).status).toBe(400);
    expect(await contar('Enrollment', ana)).toBe(2);
  });
});

describe('DELETE /admin/users/:id/enrollments', () => {
  test('borra todas las del estudiante sin tocar a los demás', async () => {
    const r = await del(`/users/${ana}/enrollments`);
    expect(r.status).toBe(200);
    expect(await contar('Enrollment', ana)).toBe(0);
    expect(await contar('ModuleProgress', ana)).toBe(0);
    expect(await contar('Enrollment', luis)).toBe(2);
    expect(await contar('ModuleProgress', luis)).toBe(2);
  });

  test('acepta el ID único EPN', async () => {
    expect((await del('/users/222222222/enrollments')).status).toBe(200);
    expect(await contar('Enrollment', luis)).toBe(0);
    expect(await contar('Enrollment', ana)).toBe(2);
  });

  test('responde 400 o 404 si el usuario no es válido o no existe', async () => {
    expect((await del('/users/abc/enrollments')).status).toBe(400);
    expect((await del('/users/999999/enrollments')).status).toBe(404);
  });

  test('solo un administrador puede borrar', async () => {
    expect((await del(`/users/${ana}/enrollments`, null)).status).toBe(401);
    expect((await del(`/users/${ana}/enrollments`, ana)).status).toBe(403);
    expect((await del(`/users/${ana}/enrollments/${rutaA}`, ana)).status).toBe(403);
    expect(await contar('Enrollment', ana)).toBe(2);
  });
});
