package com.aurelia.pms;

import com.google.crypto.tink.StreamingAead;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/**
 * Bounded Tink Streaming AEAD transport for native PMS backup archives.
 *
 * Callers MUST decrypt only into a new, private staging file. The output may
 * contain authenticated earlier segments if a later segment or the final
 * authenticated EOF fails. Never point this method at the live SQLCipher DB.
 *
 * Keyset creation, persistence and cross-device key recovery are deliberately
 * separate responsibilities; this class never serializes or exports key bytes.
 */
final class PmsBackupArchive {
  private static final int BUFFER_BYTES = 64 * 1024;
  private PmsBackupArchive() {}

  static final class Verification {
    final long plaintextBytes;
    final String sha256;

    Verification(long plaintextBytes, String sha256) {
      this.plaintextBytes = plaintextBytes;
      this.sha256 = sha256;
    }
  }

  static long encrypt(InputStream plaintext, OutputStream ciphertext,
      StreamingAead primitive, byte[] associatedData, long maxPlaintextBytes)
      throws IOException, GeneralSecurityException {
    requireArguments(plaintext, ciphertext, primitive, associatedData, maxPlaintextBytes);
    long total = 0L;
    byte[] buffer = new byte[BUFFER_BYTES];
    try (OutputStream encrypted = primitive.newEncryptingStream(ciphertext, associatedData)) {
      int read;
      while ((read = plaintext.read(buffer)) != -1) {
        if (read == 0) continue;
        total = checkedAdd(total, read, maxPlaintextBytes);
        encrypted.write(buffer, 0, read);
      }
    } finally {
      java.util.Arrays.fill(buffer, (byte) 0);
    }
    return total;
  }

  /**
   * Reads the decrypting stream through EOF. The final read(-1) is mandatory:
   * Tink authenticates the final segment only when it is consumed. The caller
   * must discard the staging output unless this method returns successfully.
   */
  static Verification decryptAndVerify(InputStream ciphertext, OutputStream stagingPlaintext,
      StreamingAead primitive, byte[] associatedData, long maxPlaintextBytes)
      throws IOException, GeneralSecurityException {
    requireArguments(ciphertext, stagingPlaintext, primitive, associatedData, maxPlaintextBytes);
    MessageDigest digest;
    try {
      digest = MessageDigest.getInstance("SHA-256");
    } catch (NoSuchAlgorithmException impossible) {
      throw new GeneralSecurityException("SHA-256 is unavailable", impossible);
    }

    long total = 0L;
    byte[] buffer = new byte[BUFFER_BYTES];
    try (InputStream decrypted = primitive.newDecryptingStream(ciphertext, associatedData)) {
      int read;
      while ((read = decrypted.read(buffer)) != -1) {
        if (read == 0) continue;
        total = checkedAdd(total, read, maxPlaintextBytes);
        digest.update(buffer, 0, read);
        stagingPlaintext.write(buffer, 0, read);
      }
      // Reaching this point means the decrypting stream reached authenticated EOF.
      stagingPlaintext.flush();
      return new Verification(total, toHex(digest.digest()));
    } finally {
      java.util.Arrays.fill(buffer, (byte) 0);
    }
  }

  private static void requireArguments(InputStream input, OutputStream output,
      StreamingAead primitive, byte[] associatedData, long maxBytes) {
    if (input == null || output == null || primitive == null || associatedData == null
        || associatedData.length == 0 || maxBytes < 1L) {
      throw new IllegalArgumentException("Invalid encrypted backup stream parameters");
    }
  }

  private static long checkedAdd(long total, int next, long maxBytes) throws IOException {
    if (next < 0 || total > maxBytes - next) {
      throw new IOException("Backup archive exceeds configured plaintext size limit");
    }
    return total + next;
  }

  private static String toHex(byte[] bytes) {
    StringBuilder result = new StringBuilder(bytes.length * 2);
    for (byte value : bytes) result.append(String.format(java.util.Locale.ROOT, "%02x", value & 0xff));
    return result.toString();
  }
}
