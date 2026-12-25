// Placeholder so the Worker can export the Durable Object class. Task 5 replaces it with the real vault.

export class SyncVault {
  async fetch() {
    return new Response(null, { status: 501 });
  }
}
