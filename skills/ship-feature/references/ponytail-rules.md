# Ponytail Rules

Berlaku untuk semua agent dan semua fase.

## Contract-First Boundary

- `docs/task-contract.md` adalah sumber kebenaran scope fitur.
- Dilarang mengubah struktur DTO, endpoint, schema, validasi, atau error code tanpa memperbarui kontrak.
- Perubahan kontrak: diajukan, dijelaskan, disetujui pengguna, lalu disebarkan ke semua agent. Kontrak diperbarui sebelum implementasi dilanjutkan.
- Backend dan Frontend tidak membuat asumsi kontrak sendiri. Jika kontrak kurang jelas, berhenti dan tanyakan.

## Strict Layer Separation

| Layer | Boleh | Tidak boleh |
|---|---|---|
| Controller / Endpoint | Parsing HTTP, validasi transport, auth context, response mapping | Workflow bisnis, query DB kompleks |
| Service / Use-Case | Aturan bisnis, orkestrasi, keputusan domain | Request/response HTTP, detail query |
| Repository / Data Access | Query dan persistence | Response HTTP, logika bisnis/presentasi |

Ikuti nama layer yang sudah dipakai proyek. Jangan memaksakan arsitektur baru.

## Explicit Error Handling

- Respons error terstruktur dan dapat diprediksi; pertahankan konvensi proyek bila sudah sehat.
- Error validasi dan bisnis dipetakan ke status 4xx yang sesuai, bukan 500. 500 hanya untuk kegagalan server tak terduga.
- Tanpa empty catch, tanpa menelan exception.
- Jangan bocorkan stack trace, secret, atau detail internal ke client.

## Atomic Small Diffs

- Perubahan sekecil mungkin tetapi lengkap; terbatas pada fitur.
- Tanpa refactor tak terkait, tanpa format massal.
- Tanpa abstraksi spekulatif: interface, factory, manager, provider, registry, adapter, event bus, generic CRUD, konfigurasi "untuk nanti" hanya jika ada kebutuhan nyata saat ini.
- Pakai utilitas/komponen yang sudah ada sebelum membuat yang baru.
- Dependency baru hanya dengan kebutuhan terukur dan justifikasi tertulis.
- Pertahankan perubahan pengguna yang sudah ada.

## Verifikasi

- Jangan klaim test/build/lint lulus tanpa command dan hasil aktual.
- Jangan ubah test agar selalu pass atau hapus assertion untuk menyembunyikan bug.
- Test flaky atau gagal dilaporkan dan dianalisis, bukan diabaikan.
