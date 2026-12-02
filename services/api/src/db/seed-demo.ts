/**
 * Datos de demo para desarrollar la UI: comercios con menús completos, dueños, clientes con
 * direcciones, repartidores, promociones, pedidos en curso y un historial de pedidos terminados
 * (con repartos y calificaciones). Con `PIXABAY_API_KEY`, además logos, portadas y fotos de productos.
 *
 *   npm run db:seed:demo -w @pedilo/api
 *
 * Idempotente: lo que ya existe se saltea. Los datos están en `demo-data.ts`; la carga, en
 * `demo-seed.ts`, y las fotos, en `demo-images.ts`.
 */
import { loadConfig } from "../config";
import { configureMedia, createLocalStorage, createSupabaseStorage } from "../lib/media";
import { createSupabaseMasterCatalog } from "../modules/master-catalog/client";
import { createDb } from "./client";
import { pixabaySource, seedDemoImages } from "./demo-images";
import { seedDemo } from "./demo-seed";

const config = loadConfig();
if (config.env === "production") {
  console.error("db:seed:demo no se corre en producción.");
  process.exit(1);
}
const dbHost = new URL(config.databaseUrl).hostname;
const localDb = ["localhost", "127.0.0.1", "::1"].includes(dbHost);
console.log(`Cargando la demo en ${dbHost} (entorno ${config.env})…`);
const { db, close } = createDb(config.databaseUrl);

async function images() {
  const pixabayKey = process.env.PIXABAY_API_KEY;
  if (!pixabayKey) {
    console.log("\nFotos: salteadas (falta PIXABAY_API_KEY en services/api/.env).");
    return;
  }
  // Fotos en disco local con la base remota quedarían rotas para la API desplegada.
  if (config.media.driver === "local" && !localDb) {
    console.log("\nFotos: salteadas. La base es remota pero las fotos irían al disco local: poné MEDIA_STORAGE=supabase (con SUPABASE_URL y SUPABASE_SECRET_KEY).");
    return;
  }
  configureMedia(config.media.driver === "supabase" ? createSupabaseStorage(config.media) : createLocalStorage(config.media.dir));
  const catalog = config.masterCatalog ? createSupabaseMasterCatalog(config.masterCatalog) : null;
  console.log(`\nSubiendo fotos (${config.media.driver === "supabase" ? "Supabase Storage" : "disco local"})…`);
  const r = await seedDemoImages(db, pixabaySource(pixabayKey, catalog));
  console.log(`  Logos y portadas nuevos: ${r.merchantImages} · Fotos de productos nuevas: ${r.productImages}`);
  if (r.failed.length) console.log(`  Sin foto:\n${r.failed.map((f) => `    - ${f}`).join("\n")}`);
}

try {
  const r = await seedDemo(db, { orderTokenSecret: config.orderTokenSecret });
  console.log(`Demo cargada:\n${r.merchants.join("\n")}`);
  console.log(`  Clientes nuevos: ${r.customers} · Repartidores nuevos: ${r.couriers} · Promos nuevas: ${r.promotions}`);
  console.log(`  Pedidos en curso nuevos: ${r.liveOrders} · Pedidos del historial nuevos: ${r.historyOrders}`);
  await images();
  console.log(`\nEntrar al panel como dueño:     npm run dev:token -w @pedilo/api -- --name esquina`);
  console.log(`Entrar como cliente:            npm run dev:token -w @pedilo/api -- --name ana`);
  console.log(`Entrar como repartidor:         npm run dev:token -w @pedilo/api -- --name repa-diego`);
  console.log(`Entrar al admin:                npm run dev:token -w @pedilo/api -- --name ignacio --admin`);
} finally {
  await close();
}
