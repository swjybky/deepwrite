<script setup lang="ts">
import { deepwriteApi } from "../api/deepwrite";
import { createScopedTranslator } from "../i18n";
import { onUnmounted, ref } from "vue";
import {
  MarketplaceLoginInputSchema,
  MarketplaceEmailLoginInputSchema,
  MarketplacePasswordResetInputSchema,
  MarketplaceRegisterInputSchema,
  type MarketplaceSession
} from "@deepwrite/contracts/renderer";
import { uiMessage } from "../ui-feedback";
import { marketplaceAccountError } from "../utils/marketplaceAccountError";
import MarketplaceEmailFields from "./MarketplaceEmailFields.vue";

const t = createScopedTranslator("components.marketplaceAuthForm");
const emit = defineEmits<{ authenticated: [session: MarketplaceSession] }>();
const authMode = ref<"login" | "register" | "reset">("login");
const loginMethod = ref<"username-password" | "email-password" | "email-code">(
  "username-password"
);
const pending = ref(false);
const sending = ref(false);
const username = ref("");
const password = ref("");
const displayName = ref("");
const email = ref("");
const emailCode = ref("");
const loginEmail = ref("");
const loginCode = ref("");
const resetCode = ref("");
const newPassword = ref("");
let alive = true;
onUnmounted(() => {
  alive = false;
});
async function submitReset(): Promise<void> {
  const api = deepwriteApi();
  if (!api || pending.value || sending.value) return;
  const reset = MarketplacePasswordResetInputSchema.safeParse({
    email: loginEmail.value,
    emailCode: resetCode.value,
    newPassword: newPassword.value
  });
  if (!reset.success) {
    uiMessage.warning(t("enterAValidEmailCodeAndNewPassword"));
    return;
  }
  pending.value = true;
  try {
    await api.marketplace.resetPassword(reset.data);
    if (!alive) return;
    resetCode.value = "";
    newPassword.value = "";
    password.value = "";
    loginMethod.value = "email-password";
    authMode.value = "login";
    uiMessage.success(t("passwordResetSignInWithNewPassword"));
  } catch (error: unknown) {
    if (alive)
      uiMessage.error(
        marketplaceAccountError(error, t("couldNotResetPasswordTryAgainLater"))
      );
  } finally {
    if (alive) pending.value = false;
  }
}
async function submitAuth(): Promise<void> {
  const api = deepwriteApi();
  if (!api || pending.value || sending.value) return;
  const login = MarketplaceLoginInputSchema.safeParse(
    loginMethod.value === "email-password"
      ? { email: loginEmail.value, password: password.value }
      : { username: username.value, password: password.value }
  );
  const codeLogin = MarketplaceEmailLoginInputSchema.safeParse({
    email: loginEmail.value,
    emailCode: loginCode.value
  });
  const registration = MarketplaceRegisterInputSchema.safeParse({
    username: username.value.trim(),
    password: password.value,
    displayName: displayName.value.trim() || undefined,
    email: email.value,
    emailCode: emailCode.value
  });
  if (
    authMode.value === "register"
      ? !registration.success
      : loginMethod.value === "email-code"
        ? !codeLogin.success
        : !login.success
  ) {
    uiMessage.warning(
      authMode.value === "register"
        ? t("enterAUsernameAPasswordOfAtLeast8")
        : loginMethod.value === "email-code"
          ? t("enterAValidEmailAndCode")
          : t("enterAValidAccountAndPassword")
    );
    return;
  }
  pending.value = true;
  try {
    let session: MarketplaceSession;
    if (authMode.value === "register" && registration.success) {
      session = await api.marketplace.register(registration.data);
    } else if (loginMethod.value === "email-code" && codeLogin.success) {
      session = await api.marketplace.loginWithEmailCode(codeLogin.data);
    } else if (login.success) {
      session = await api.marketplace.login(login.data);
    } else {
      return;
    }
    if (!alive) return;
    password.value = "";
    emailCode.value = "";
    loginCode.value = "";
    uiMessage.success(
      authMode.value === "login" ? t("signedIn") : t("registeredAndSignedIn")
    );
    emit("authenticated", session);
  } catch (error: unknown) {
    if (alive)
      uiMessage.error(
        marketplaceAccountError(
          error,
          t("couldNotSignInOrRegisterTryAgainLater")
        )
      );
  } finally {
    if (alive) pending.value = false;
  }
}
</script>
<template>
  <section class="auth-shell">
    <div class="auth-card">
      <header class="auth-head">
        <h2>
          {{
            authMode === "login"
              ? t("welcomeBack")
              : authMode === "register"
                ? t("createAccount")
                : t("resetPassword")
          }}
        </h2>
        <p>
          {{
            authMode === "login"
              ? t("signInLead")
              : authMode === "register"
                ? t("registerLead")
                : t("resetLead")
          }}
        </p>
      </header>
      <form
        class="auth-form"
        novalidate
        @submit.prevent="authMode === 'reset' ? submitReset() : submitAuth()"
      >
        <div
          v-if="authMode === 'login'"
          class="auth-methods"
          role="group"
          :aria-label="t('signInMethod')"
        >
          <button
            v-for="method in [
              'username-password',
              'email-password',
              'email-code'
            ] as const"
            :key="method"
            type="button"
            :aria-pressed="loginMethod === method"
            :class="{ active: loginMethod === method }"
            :disabled="pending || sending"
            @click="loginMethod = method"
          >
            {{
              method === "username-password"
                ? t("usernamePassword")
                : method === "email-password"
                  ? t("emailPassword")
                  : t("emailCodeLogin")
            }}
          </button>
        </div>
        <div
          v-if="
            authMode === 'register' ||
            (authMode === 'login' && loginMethod === 'username-password')
          "
          class="auth-pair"
        >
          <label
            ><span>{{ t("username") }}</span
            ><input
              v-model="username"
              autocomplete="username"
              maxlength="120"
              required
              :disabled="pending"
          /></label>
          <label v-if="authMode === 'register'"
            ><span>{{ t("displayNameOptional") }}</span
            ><input
              v-model="displayName"
              autocomplete="nickname"
              maxlength="120"
              :disabled="pending"
          /></label>
        </div>
        <label v-if="authMode === 'login' && loginMethod === 'email-password'">
          <span>{{ t("email") }}</span>
          <input
            v-model="loginEmail"
            type="email"
            autocomplete="email"
            maxlength="320"
            required
            :disabled="pending"
          />
        </label>
        <label
          v-if="
            authMode === 'register' ||
            (authMode === 'login' && loginMethod !== 'email-code')
          "
          ><span>{{ t("password") }}</span
          ><input
            v-model="password"
            type="password"
            :autocomplete="
              authMode === 'login' ? 'current-password' : 'new-password'
            "
            maxlength="128"
            required
            :disabled="pending"
        /></label>
        <button
          v-if="authMode === 'login' && loginMethod !== 'email-code'"
          class="auth-forgot"
          type="button"
          :disabled="pending || sending"
          @click="authMode = 'reset'"
        >
          {{ t("forgotPassword") }}
        </button>
        <template v-if="authMode === 'reset'">
          <MarketplaceEmailFields
            v-model:email="loginEmail"
            v-model:code="resetCode"
            purpose="password-reset"
            :disabled="pending"
            @sending="sending = $event"
          />
          <label
            ><span>{{ t("newPassword") }}</span
            ><input
              v-model="newPassword"
              type="password"
              autocomplete="new-password"
              maxlength="128"
              required
              :disabled="pending"
          /></label>
        </template>
        <MarketplaceEmailFields
          v-if="authMode === 'register'"
          v-model:email="email"
          v-model:code="emailCode"
          purpose="register"
          :disabled="pending"
          @sending="sending = $event"
        />
        <MarketplaceEmailFields
          v-if="authMode === 'login' && loginMethod === 'email-code'"
          v-model:email="loginEmail"
          v-model:code="loginCode"
          purpose="login"
          :disabled="pending"
          @sending="sending = $event"
        />
        <button
          class="primary-button"
          type="submit"
          :disabled="pending || sending"
        >
          {{
            pending
              ? t("pleaseWait")
              : authMode === "login"
                ? t("signIn")
                : authMode === "register"
                  ? t("registerAndSignIn")
                  : t("resetPassword")
          }}
        </button>
        <p v-if="authMode === 'reset'" class="auth-switch">
          <span>{{ t("rememberedPassword") }}</span>
          <button
            type="button"
            :disabled="pending || sending"
            @click="authMode = 'login'"
          >
            {{ t("backToSignIn") }}
          </button>
        </p>
        <p v-else class="auth-switch">
          <span>{{
            authMode === "login" ? t("noAccountYet") : t("alreadyHaveAccount")
          }}</span>
          <button
            type="button"
            :disabled="pending || sending"
            @click="authMode = authMode === 'login' ? 'register' : 'login'"
          >
            {{ authMode === "login" ? t("register") : t("signIn") }}
          </button>
        </p>
      </form>
    </div>
  </section>
</template>
<style scoped src="./marketplace-account.css"></style>
