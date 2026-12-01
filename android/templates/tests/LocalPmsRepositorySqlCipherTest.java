package com.aurelia.pms;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.content.ContentValues;
import android.content.Context;

import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import net.zetetic.database.sqlcipher.SQLiteDatabase;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.lang.reflect.Constructor;
import java.security.SecureRandom;
import java.util.Date;

@RunWith(AndroidJUnit4.class)
public final class LocalPmsRepositorySqlCipherTest {
  private LocalPmsRepository openRepository(Context context, byte[] key) throws Exception {
    Constructor<LocalPmsRepository> constructor =
        LocalPmsRepository.class.getDeclaredConstructor(Context.class, byte[].class);
    constructor.setAccessible(true);
    return constructor.newInstance(context, key.clone());
  }

  @Test
  public void freshEncryptedWorkspaceMigratesAndListsUpiEntitiesAfterReopen() throws Exception {
    Context context = ApplicationProvider.getApplicationContext();
    context.deleteDatabase("aurelia-pms.db");
    byte[] key = new byte[32];
    new SecureRandom().nextBytes(key);
    LocalPmsRepository repository = null;
    try {
      System.loadLibrary("sqlcipher");
      repository = openRepository(context, key);
      repository.getWritableDatabase();

      JSONObject initialIntegrity = repository.storageIntegrityCheck();
      assertTrue("new database must pass SQLCipher and SQLite integrity checks", initialIntegrity.optBoolean("ok"));
      assertEquals("legacy", repository.storageAuthority().optString("state"));

      for (String type : new String[] {"upi_session", "upi_evidence", "upi_payment", "upi_refund", "upi_audit"}) {
        assertEquals("UPI entity list should be readable for " + type, 0, repository.listEntities(type).length());
      }

      SQLiteDatabase db = repository.getWritableDatabase();
      ContentValues entity = new ContentValues();
      entity.put("entity_type", "upi_session");
      entity.put("entity_id", "instrumented-session");
      entity.put("version", 1);
      entity.put("data_json", "{\\"id\\":\\"instrumented-session\\",\\"status\\":\\"ACTIVE\\"}");
      entity.put("updated_at", System.currentTimeMillis());
      db.insertOrThrow("pms_entities", null, entity);

      JSONArray sessions = repository.listEntities("upi_session");
      assertEquals(1, sessions.length());
      assertEquals("instrumented-session", sessions.getJSONObject(0).getString("id"));

      String source = "{\\"legacy\\":true}";
      String canonical = "{\\"rooms\\":[],\\"bookings\\":[],\\"guests\\":[],\\"tables\\":[],\\"settings\\":{}}";
      JSONObject migration = repository.migrateWorkspace(
          "instrumented-workspace-v1",
          "instrumented-source",
          new Date().toInstant().toString(),
          source,
          canonical
      );
      assertNotNull(migration.optString("sha256", null));
      JSONObject workspace = repository.getWorkspaceState();
      assertNotNull(workspace);
      assertEquals(canonical, workspace.getString("raw"));
      assertEquals("canonical", repository.storageAuthority().optString("state"));
      assertTrue("migrated database must pass integrity checks", repository.storageIntegrityCheck().optBoolean("ok"));

      repository.close();
      repository = openRepository(context, key);
      assertEquals(1, repository.listEntities("upi_session").length());
      assertEquals(canonical, repository.getWorkspaceState().getString("raw"));
      assertTrue(repository.storageIntegrityCheck().optBoolean("ok"));
    } finally {
      if (repository != null) repository.close();
      java.util.Arrays.fill(key, (byte) 0);
      context.deleteDatabase("aurelia-pms.db");
    }
  }
}
