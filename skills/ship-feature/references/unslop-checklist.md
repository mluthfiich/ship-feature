# Unslop Checklist

Dipakai oleh agent implementasi sebelum melapor selesai, dan oleh `quality-unslop-reviewer`.

## Anti-Slop Code

- [ ] Hapus komentar yang hanya mengulang kode.
- [ ] Hapus wrapper satu baris tanpa nilai nyata.
- [ ] Hapus `console.log`, print, dan debug residue.
- [ ] Tanpa `any`.
- [ ] Tanpa type assertion paksa tanpa bukti/justifikasi kuat.
- [ ] Hapus dead code, unused import, variabel tak terpakai, TODO/placeholder palsu.
- [ ] Tanpa abstraksi spekulatif, konfigurasi berlebihan, atau dependency tak perlu.
- [ ] Tanpa duplikasi business logic.
- [ ] Penamaan konsisten dengan repository.

## Anti-Slop UI

- [ ] Tidak ada tumpukan kartu seragam tanpa alasan informasi/UX.
- [ ] Tidak ada shadow berlebihan, glow, glassmorphism, atau animasi tanpa fungsi.
- [ ] Tidak ada gradien neon tanpa konteks brand atau fungsi.
- [ ] Tidak ada emoji pada judul antarmuka.
- [ ] Ikuti design system: warna, typography, spacing, radius, komponen. Tanpa token, warna, atau brand karangan.
- [ ] Pakai komponen proyek yang sudah ada sebelum membuat yang baru.
- [ ] Hierarki visual mengikuti kepentingan informasi dan aksi.
- [ ] Layout responsif sesuai target aplikasi.
- [ ] Loading, empty, error, success, disabled ditangani bila relevan.
- [ ] Fokus keyboard, label, dan aksesibilitas dasar terjaga.
- [ ] Tanpa elemen dekoratif yang tak menambah fungsi atau identitas.
- [ ] Tanpa lorem ipsum, data palsu, atau tombol tanpa aksi di jalur produksi.

## Anti-Slop Microcopy

- [ ] Label tombol singkat, spesifik, berorientasi aksi.
- [ ] Pesan validasi menyebut field dan cara memperbaikinya.
- [ ] Empty state menjelaskan kondisi dan langkah berikutnya bila relevan.
- [ ] Tanpa kalimat panjang, generik, berlebihan, atau berulang.
- [ ] Bahasa dan istilah konsisten dengan produk.
