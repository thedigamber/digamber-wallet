package `in`.digamber.vault

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import androidx.fragment.app.FragmentActivity
import java.security.GeneralSecurityException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class WalletKeys(private val activity: FragmentActivity) {

    private var pending: ((Cipher?) -> Unit)? = null

    private val prompt = BiometricPrompt(
        activity,
        ContextCompat.getMainExecutor(activity),
        object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) = finish(result.cryptoObject?.cipher)

            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) = finish(null)
        },
    )

    fun available(): Boolean =
        BiometricManager.from(activity).canAuthenticate(BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS

    fun saved(): Boolean =
        try {
            prefs().contains(KEY_BLOB) && keyStore().containsAlias(ALIAS)
        } catch (e: GeneralSecurityException) {
            false
        } catch (e: java.io.IOException) {
            false
        }

    fun save(secret: ByteArray, done: (Boolean) -> Unit) {
        if (secret.size != SECRET_SIZE || !available()) {
            secret.fill(0)
            done(false)
            return
        }
        val cipher = try {
            deleteKey()
            Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.ENCRYPT_MODE, newKey()) }
        } catch (e: GeneralSecurityException) {
            secret.fill(0)
            done(false)
            return
        } catch (e: RuntimeException) {
            secret.fill(0)
            done(false)
            return
        }
        ask(cipher, activity.getString(R.string.wallet_fp_on_title)) { ready ->
            try {
                if (ready == null) {
                    done(false)
                } else {
                    val sealed = ready.doFinal(secret)
                    val blob = ready.iv + sealed
                    prefs().edit { putString(KEY_BLOB, Base64.encodeToString(blob, Base64.NO_WRAP)) }
                    done(true)
                }
            } catch (e: GeneralSecurityException) {
                done(false)
            } catch (e: RuntimeException) {
                done(false)
            } finally {
                secret.fill(0)
            }
        }
    }

    fun load(done: (ByteArray?) -> Unit) {
        val blob = try {
            prefs().getString(KEY_BLOB, null)?.let { Base64.decode(it, Base64.NO_WRAP) }
        } catch (e: IllegalArgumentException) {
            null
        }
        if (blob == null || blob.size <= IV_SIZE + TAG_BYTES) {
            done(null)
            return
        }
        val cipher = try {
            val key = keyStore().getKey(ALIAS, null) as? SecretKey
            if (key == null) {
                done(null)
                return
            }
            Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BYTES * 8, blob, 0, IV_SIZE)) }
        } catch (e: KeyPermanentlyInvalidatedException) {
            forget()
            done(null)
            return
        } catch (e: GeneralSecurityException) {
            done(null)
            return
        } catch (e: java.io.IOException) {
            done(null)
            return
        } catch (e: RuntimeException) {
            done(null)
            return
        }
        ask(cipher, activity.getString(R.string.wallet_fp_unlock_title)) { ready ->
            if (ready == null) {
                done(null)
            } else {
                try {
                    done(ready.doFinal(blob, IV_SIZE, blob.size - IV_SIZE))
                } catch (e: GeneralSecurityException) {
                    done(null)
                } catch (e: RuntimeException) {
                    done(null)
                }
            }
        }
    }

    fun forget() {
        prefs().edit { remove(KEY_BLOB) }
        deleteKey()
    }

    private fun ask(cipher: Cipher, title: String, then: (Cipher?) -> Unit) {
        if (pending != null) {
            then(null)
            return
        }
        pending = then
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle(title)
            .setSubtitle(activity.getString(R.string.wallet_fp_subtitle))
            .setNegativeButtonText(activity.getString(R.string.wallet_fp_use_password))
            .setAllowedAuthenticators(BIOMETRIC_STRONG)
            .setConfirmationRequired(false)
            .build()
        try {
            prompt.authenticate(info, BiometricPrompt.CryptoObject(cipher))
        } catch (e: RuntimeException) {
            finish(null)
        }
    }

    private fun finish(cipher: Cipher?) {
        val callback = pending
        pending = null
        callback?.invoke(cipher)
    }

    private fun newKey(): SecretKey {
        val builder = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
        }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        generator.init(builder.build())
        return generator.generateKey()
    }

    private fun deleteKey() {
        try {
            val store = keyStore()
            if (store.containsAlias(ALIAS)) store.deleteEntry(ALIAS)
        } catch (e: GeneralSecurityException) {
            return
        } catch (e: java.io.IOException) {
            return
        }
    }

    private fun keyStore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    private fun prefs(): SharedPreferences =
        activity.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    private companion object {
        const val KEYSTORE = "AndroidKeyStore"
        const val ALIAS = "dv_wallet_unlock_v1"
        const val FILE = "wallet_keys"
        const val KEY_BLOB = "sealed_key"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val IV_SIZE = 12
        const val TAG_BYTES = 16
        const val SECRET_SIZE = 32
    }
}
