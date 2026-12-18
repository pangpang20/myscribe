<script setup lang="ts">
defineProps<{ title: string; width?: string }>();
const emit = defineEmits<{ (e: 'close'): void }>();
</script>

<template>
  <div class="ms-modal-mask" @mousedown.self="emit('close')">
    <div class="ms-modal" :style="{ width: width || '520px' }">
      <div class="ms-modal-head"><span>{{ title }}</span><button class="ms-btn ghost icon sm" title="关闭" @click="emit('close')">✕</button></div>
      <div class="ms-modal-body"><slot /></div>
      <div class="ms-modal-foot" v-if="$slots.foot"><slot name="foot" /></div>
    </div>
  </div>
</template>
