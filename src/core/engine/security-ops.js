/**
 * Security Operations Sub-Module
 * Real password removal (Unlock) and AES-256 protection (Protect), both fully client-side.
 */

import { encryptPdfBytes, decryptPdfBytes } from '../pdf-security.js';

export class SecurityOperations {
  /**
   * Removes password encryption and restrictions from a PDF.
   * Throws PdfPasswordError when the password is wrong.
   */
  static async unlockPdf(encryptedBytes, password = '') {
    return decryptPdfBytes(encryptedBytes, password);
  }

  /**
   * Applies AES-256 password protection and returns the protected bytes.
   */
  static async protectPdf(pdfBytes, userPassword, ownerPassword, permissions) {
    return encryptPdfBytes(pdfBytes, { userPassword, ownerPassword, permissions });
  }
}
