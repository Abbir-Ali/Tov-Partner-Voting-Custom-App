#!/usr/bin/env node
import { config } from "dotenv";
config();

const { getAdminClient } = await import("../app/services/admin-token.server.js");

async function check() {
  const admin = await getAdminClient("abbir-official-dev-store.myshopify.com");
  const res = await admin.graphql(`
    query {
      metaobjectDefinitions(first: 20) {
        nodes {
          type
          name
          fieldDefinitions {
            key
            type { name }
          }
        }
      }
    }
  `);
  const data = await res.json();
  console.log("Metaobject definitions on store:");
  for (const def of data.data.metaobjectDefinitions.nodes) {
    console.log(`  - ${def.type}: ${def.name} (${def.fieldDefinitions.length} fields)`);
  }
}

check().catch(console.error);
