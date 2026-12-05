<script setup lang="ts">
import { onMounted, ref } from "vue";

const apiStatus = ref("Проверяем подключение…");

onMounted(async () => {
  try {
    const response = await fetch("/api/health", { signal: AbortSignal.timeout(3_000) });
    const result = response.ok ? await response.json() : null;
    apiStatus.value = result?.status === "ok" ? "Сервер подключён" : "Сервер недоступен";
  } catch {
    apiStatus.value = "Сервер недоступен";
  }
});
</script>

<template>
  <main>
    <h1>Заявки на возврат</h1>
    <p role="status">{{ apiStatus }}</p>
  </main>
</template>

<style>
:root {
  color: #182638;
  background: #f6f7fa;
  font-family: system-ui, sans-serif;
}

main {
  max-width: 44rem;
  margin: 4rem auto;
  padding: 0 1.5rem;
}

h1 {
  font-size: clamp(1.8rem, 6vw, 3rem);
  line-height: 1.1;
  margin: 0 0 1rem;
}

p {
  color: #42526a;
}
</style>
