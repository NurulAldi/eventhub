/**
 * Automated Integration Test for EventHub PostgreSQL Database Server & Week 5 Features
 * Menguji:
 * 1. Konektivitas & Skema Tabel PostgreSQL (users, events, event_registrations, user_wishlists, notification_preferences, user_notifications)
 * 2. Operasi CRUD Event
 * 3. Persistensi Registrasi Tiket (atomik, transaksi DB, penolakan duplikasi, kuota konsisten, penolakan pemilik event)
 * 4. Persistensi Wishlist/Bookmark (tambah/hapus, isolasi data per user)
 * 5. Persistensi Preferensi Notifikasi & Notifikasi (kategori notifikasi tersimpan di PostgreSQL)
 * 6. Validasi Input Payload dengan Zod
 * 7. Rate Limiting pada Endpoint Autentikasi (HTTP 429 & Retry-After)
 * 8. REST API Route Handlers
 * Jalankan via: npm run test:integration
 */

import { NextRequest } from "next/server";
import { initSchema, query, queryOne, testConnection, getPool } from "../lib/db";
import { runMigrations } from "../lib/migrations";
import {
  EventDeletionConflictError,
  getAdminEvents,
  getAllEvents,
  getPendingEventSubmissions,
  getVisibleEventById,
  createEvent,
  updateEvent,
  deleteEvent,
} from "../lib/services/event-service";
import { getStorageObjectPath } from "../lib/services/storage-service";
import {
  registerUserForEvent,
  getUserRegistrations,
  RegistrationError,
} from "../lib/services/registration-service";
import {
  toggleUserWishlist,
  getUserWishlistEventIds,
  getUserWishlistEvents,
  removeInactiveEventsFromWishlists,
} from "../lib/services/wishlist-service";
import {
  getUserNotificationPreferences,
  getUserNotifications,
  syncUserNotifications,
  updateUserNotificationPreferences,
} from "../lib/services/notification-service";
import { checkRateLimit, resetRateLimit } from "../lib/rate-limit";
import {
  deliverLifecycleReminder,
  recoverStaleLifecycleEmails,
  type LifecycleEmailRow,
} from "../lib/event-lifecycle-jobs";
import { EmailDeliveryError } from "../lib/email-monetization";
import { updateEventSchema } from "../lib/validations";
import { GET as getEventsRoute, POST as postEventRoute } from "../app/api/events/route";
import { GET as getEventByIdRoute } from "../app/api/events/[id]/route";
import { POST as loginRoute } from "../app/api/auth/login/route";
import { POST as registerRoute } from "../app/api/auth/register/route";

let passedCount = 0;
let failedCount = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  if (condition) {
    console.log(`  ✓ PASS: ${testName}`);
    passedCount++;
  } else {
    console.error(`  ✗ FAIL: ${testName} ${detail ? `(${detail})` : ""}`);
    failedCount++;
  }
}

async function runTests() {
  console.log("====================================================");
  console.log("   EventHub UNP — PostgreSQL Server Test Suite      ");
  console.log("====================================================\n");

  const createdTestIds: string[] = [];
  const createdUserIds: string[] = [];

  try {
    // 1. Uji Database Server Connectivity & Skema
    console.log("[1] Pengujian Koneksi ke PostgreSQL Database Server");
    try {
      const conn = await testConnection();
      assert(conn.ok, "Koneksi ke PostgreSQL Server eksternal berhasil", conn.error);
      if (conn.version) {
        console.log(`    Info Server: ${conn.version}`);
      }

      await initSchema();
      await runMigrations();
      const requiredTables = [
        "users",
        "events",
        "event_registrations",
        "user_wishlists",
        "notification_preferences",
        "user_notifications",
        "event_storage_assets",
      ];
      const tableCheck = await query<{ table_name: string }>(
        `SELECT table_name
         FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name = ANY($1::varchar[])`,
        [requiredTables]
      );
      assert(
        tableCheck.length === requiredTables.length,
        "Seluruh tabel inti dan event_storage_assets tersedia di PostgreSQL Server"
      );
    } catch (err) {
      assert(false, "Koneksi database & skema server", String(err));
    }

    // 2. Setup Data Pengujian Sementara
    console.log("\n[2] Setup Data Pengujian Terisolasi (Users & Events)");
    let testUserId = "";
    let testUser2Id = "";
    let testAdminId = "";
    let testEvt1Id = "";
    let testEvt2Id = "";
    let limitedQuotaEvtId = "";

    try {
      // Buat user uji
      const testEmail1 = `test_user_${Date.now()}@example.com`;
      const testEmail2 = `test_user2_${Date.now()}@example.com`;

      const user1 = await queryOne<{ id: string }>(
        `INSERT INTO users (name, email, university, password_hash, role)
         VALUES ($1, $2, $3, $4, 'user')
         RETURNING id`,
        ["User Uji 1", testEmail1, "UNP Padang", "fakehash"]
      );
      if (user1) {
        testUserId = user1.id;
        createdUserIds.push(testUserId);
      }

      const user2 = await queryOne<{ id: string }>(
        `INSERT INTO users (name, email, university, password_hash, role)
         VALUES ($1, $2, $3, $4, 'user')
         RETURNING id`,
        ["User Uji 2", testEmail2, "UNP Padang", "fakehash"]
      );
      if (user2) {
        testUser2Id = user2.id;
        createdUserIds.push(testUser2Id);
      }

      const adminUser = await queryOne<{ id: string }>(
        `INSERT INTO users (name, email, university, password_hash, role)
         VALUES ($1, $2, $3, $4, 'admin')
         RETURNING id`,
        ["Admin Uji", `test_admin_${Date.now()}@example.com`, "UNP Padang", "fakehash"]
      );
      if (adminUser) {
        testAdminId = adminUser.id;
        createdUserIds.push(testAdminId);
      }

      // Buat event uji
      const evt1 = await createEvent({
        title: "Test Event Seminar AI",
        description: "Deskripsi seminar AI pengujian sistem database.",
        date: "2027-11-20",
        time: "09:00 - 12:00 WIB",
        location: "Gedung Uji A",
        latitude: -0.950505,
        longitude: 100.353183,
        category: "Seminar",
        organizer: "Panitia Uji AI",
        price: 0,
        quota: 100,
        status: "active",
      });
      testEvt1Id = evt1.id;
      createdTestIds.push(testEvt1Id);

      const evt2 = await createEvent({
        title: "Test Event Workshop Web",
        description: "Deskripsi workshop web pengujian sistem database.",
        date: "2027-11-25",
        time: "13:00 - 16:00 WIB",
        location: "Lab Komputer Uji",
        latitude: -0.951505,
        longitude: 100.354183,
        category: "Workshop",
        organizer: "Panitia Uji Web",
        price: 50000,
        quota: 50,
        status: "active",
      });
      testEvt2Id = evt2.id;
      createdTestIds.push(testEvt2Id);

      // Event kuota 1 untuk menguji quota limit
      const evtLimited = await createEvent({
        title: "Test Event Kuota Terbatas",
        description: "Deskripsi event kuota 1 peserta.",
        date: "2027-11-28",
        time: "10:00 - 12:00 WIB",
        location: "Ruang Rapat",
        latitude: -0.952505,
        longitude: 100.355183,
        category: "Lomba",
        organizer: "Juri Lomba",
        price: 0,
        quota: 1,
        status: "active",
      });
      limitedQuotaEvtId = evtLimited.id;
      createdTestIds.push(limitedQuotaEvtId);

      assert(
        !!testUserId && !!testUser2Id && !!testAdminId && !!testEvt1Id && !!testEvt2Id,
        "User dan Event pengujian sementara berhasil dibuat"
      );
    } catch (err) {
      assert(false, "Setup data pengujian", String(err));
    }

    // 3. Pengujian Service Layer Events
    console.log("\n[3] Pengujian Service Layer (Query & Filter Database Server)");
    try {
      const allEvents = await getAllEvents();
      assert(allEvents.length >= 2, "getAllEvents mengembalikan event aktif dari PostgreSQL Server");

      const seminarEvents = await getAllEvents({ category: "Seminar" });
      assert(
        seminarEvents.some((e) => e.id === testEvt1Id),
        "Filter kategori 'Seminar' berfungsi dengan benar di server"
      );

      const searchEvents = await getAllEvents({ search: "Seminar AI" });
      assert(
        searchEvents.some((e) => e.id === testEvt1Id),
        "Pencarian kata kunci 'Seminar AI' menemukan record di server"
      );

      const freeEvents = await getAllEvents({ price: "gratis" });
      assert(
        freeEvents.every((e) => e.price === 0),
        "Filter harga 'gratis' hanya mengembalikan event berharga 0"
      );

      const paidEvents = await getAllEvents({ price: "berbayar" });
      assert(
        paidEvents.every((e) => e.price > 0),
        "Filter harga 'berbayar' hanya mengembalikan event berharga > 0"
      );

      const privateEvent = await createEvent({
        title: "Test Event Pending Tersembunyi",
        description: "Event pending untuk menguji batas visibilitas publik.",
        date: "2027-11-29",
        time: "09:00 - 12:00 WIB",
        location: "Gedung Uji Privasi",
        latitude: -0.950505,
        longitude: 100.353183,
        category: "Seminar",
        organizer: "User Uji 1",
        status: "pending_review",
      }, testUser2Id);
      createdTestIds.push(privateEvent.id);

      assert(
        (await getAdminEvents()).some((event) => event.id === privateEvent.id),
        "Daftar admin menyertakan pengajuan pending yang tidak tampil di daftar publik"
      );
      assert(
        (await getPendingEventSubmissions()).some((event) => event.id === privateEvent.id),
        "Query pengajuan pending mengembalikan event untuk sinkronisasi notifikasi admin"
      );
      await syncUserNotifications(testAdminId, "admin");
      assert(
        (await getUserNotifications(testAdminId, "admin"))
          .some((notification) => notification.id === `admin-submission-${privateEvent.id}`),
        "Sinkronisasi admin membuat notifikasi untuk pengajuan pending"
      );

      const allStatusEvents = await getAllEvents({ status: "Semua" });
      assert(
        !allStatusEvents.some((event) => event.id === privateEvent.id),
        "Filter status Semua tetap tidak membocorkan event pending"
      );
      assert(
        (await getVisibleEventById(privateEvent.id)) === null &&
          (await getVisibleEventById(privateEvent.id, testUser2Id))?.id === privateEvent.id,
        "Detail event pending hanya dapat dibaca pemiliknya"
      );

      await updateEvent(privateEvent.id, { status: "active" });
      const sameNameRegistration = await registerUserForEvent(testUserId, privateEvent.id);
      assert(
        sameNameRegistration.ticket.ticketStatus === "active",
        "Nama organizer yang sama tidak menggantikan pemeriksaan pemilik berbasis user ID"
      );

      await toggleUserWishlist(testUserId, privateEvent.id);
      await query(
        "UPDATE events SET archived_at = CURRENT_TIMESTAMP WHERE id = $1",
        [privateEvent.id]
      );
      const archivedRegistrationDenied = await registerUserForEvent(testUser2Id, privateEvent.id)
        .then(() => false)
        .catch((error) => error instanceof RegistrationError && error.statusCode === 400);
      await removeInactiveEventsFromWishlists([privateEvent.id]);
      assert(
        (await getVisibleEventById(privateEvent.id)) === null &&
          (await getVisibleEventById(privateEvent.id, testUser2Id))?.id === privateEvent.id &&
          !(await getAllEvents({ status: "Semua" })).some((event) => event.id === privateEvent.id),
        "Event arsip tersembunyi dari publik tetapi tetap dapat dilihat pemilik"
      );
      assert(
        archivedRegistrationDenied &&
          !(await getUserWishlistEventIds(testUserId)).includes(privateEvent.id) &&
          !(await getUserWishlistEvents(testUserId)).some((event) => event.id === privateEvent.id),
        "Event arsip tidak dapat didaftarkan dan dibersihkan dari wishlist"
      );
    } catch (err) {
      assert(false, "Service layer query & filter", String(err));
    }

    // 3b. Pengujian Update Event Tanpa Menimpa Data Penting
    console.log("\n[3b] Pengujian Update Event (Data terlindungi)");
    try {
      await updateEvent(testEvt1Id, {
        organizerType: "Komunitas",
        facilities: ["E-sertifikat", "Makan siang"],
        targetParticipants: "Mahasiswa umum",
      });
      const afterSecondUpdate = await updateEvent(testEvt1Id, { title: "Test Event Seminar AI (Revisi)" });
      assert(
        !!afterSecondUpdate &&
          afterSecondUpdate.status === "active" &&
          afterSecondUpdate.facilities?.join(",") === "E-sertifikat,Makan siang" &&
          afterSecondUpdate.targetParticipants === "Mahasiswa umum" &&
          afterSecondUpdate.organizerType === "Komunitas" &&
          afterSecondUpdate.price === 0,
        "Update kedua tidak mengembalikan status/relasi/facilities/target/penyelenggara ke default",
        JSON.stringify(afterSecondUpdate)
      );
    } catch (err) {
      assert(false, "Update event mempertahankan data sebelumnya", String(err));
    }

    // 3b2. Pengujian Perubahan Status oleh Admin Tidak Menimpa Data Event
    console.log("\n[3b2] Pengujian Perubahan Status (Nilai default tidak boleh menimpa data)");
    try {
      // Schema update hanya boleh memuat field yang benar-benar dikirim.
      const parsedStatusOnly = updateEventSchema.parse({ status: "active" });
      assert(
        Object.keys(parsedStatusOnly).length === 1 && parsedStatusOnly.status === "active",
        "updateEventSchema tidak menyisipkan nilai default saat hanya status dikirim",
        JSON.stringify(parsedStatusOnly)
      );
      const supportedStatuses = [
        "pending_review", "needs_revision", "rejected", "active",
      ] as const;
      assert(
        supportedStatuses.every((status) => updateEventSchema.safeParse({ status }).success),
        "updateEventSchema menerima hanya empat status review"
      );
      assert(
        !updateEventSchema.safeParse({ status: "completed" }).success &&
          !updateEventSchema.safeParse({ status: "published" }).success,
        "updateEventSchema menolak status di luar empat status review"
      );

      // Event dengan data khusus, lalu disetujui admin seperti di dashboard.
      const approvalEvent = await createEvent({
        title: "Test Event Persetujuan Admin",
        description: "Deskripsi event uji persetujuan admin tanpa kehilangan data.",
        descriptionBlocks: [{ id: "b1", type: "paragraph", content: "Blok deskripsi asli." }],
        date: "2027-12-05",
        durationDays: 3,
        time: "09:00 - 12:00 WIB",
        location: "Gedung Uji Persetujuan",
        latitude: -0.950505,
        longitude: 100.353183,
        eventMode: "hybrid",
        category: "Workshop",
        organizer: "Panitia Uji Persetujuan",
        price: 25000,
        quota: 40,
        requirements: ["Mahasiswa aktif", "Membawa laptop"],
        status: "pending_review",
      });

      const approved = await updateEvent(approvalEvent.id, updateEventSchema.parse({ status: "active" }));
      assert(
        !!approved &&
          approved.status === "active" &&
          approved.durationDays === 3 &&
          approved.eventMode === "hybrid" &&
          approved.price === 25000 &&
          approved.quota === 40 &&
          approved.requirements?.length === 2 &&
          approved.descriptionBlocks?.length === 1 &&
          approved.time === "09:00 - 12:00 WIB",
        "Menyetujui event tidak mengubah durasi/mode/harga/kuota/syarat/deskripsi ke default",
        JSON.stringify(approved)
      );

      // Field yang benar-benar dikirim tetap diperbarui.
      const updatedPrice = updateEventSchema.parse({ price: 30000 });
      assert(
        Object.keys(updatedPrice).length === 1 && updatedPrice.price === 30000,
        "Schema update tetap meneruskan field yang dikirim (price)",
        JSON.stringify(updatedPrice)
      );

      await deleteEvent(approvalEvent.id);

      const information = await createEvent({
        eventType: "information",
        title: "Test Informasi Dashboard",
        description: "Informasi uji untuk memastikan perubahan status tidak menghapus data.",
        date: "2027-12-10",
        location: "Informasi umum",
        category: "Beasiswa",
        organizer: "Panitia Informasi",
        status: "pending_review",
      });
      createdTestIds.push(information.id);

      const approvedInformation = await updateEvent(
        information.id,
        updateEventSchema.parse({ status: "active" })
      );
      assert(
        !!approvedInformation &&
          approvedInformation.eventType === "information" &&
          approvedInformation.status === "active" &&
          approvedInformation.title === information.title &&
          approvedInformation.description === information.description &&
          approvedInformation.location === information.location &&
          approvedInformation.price === information.price,
        "Perubahan status informasi tersimpan tanpa mengubah isi informasinya",
        JSON.stringify(approvedInformation)
      );
    } catch (err) {
      assert(false, "Perubahan status tidak menimpa data event", String(err));
    }

    // 3c. Pengujian Penghapusan Event Beserta Gambar Storage
    console.log("\n[3c] Pengujian Hapus Event & Gambar Storage");
    const originalFetch = globalThis.fetch;
    const originalStorageEnv = {
      supabaseUrl: process.env.SUPABASE_URL,
      publicSupabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
      serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      bucket: process.env.SUPABASE_STORAGE_BUCKET,
    };
    const storageDeleteRequests: string[][] = [];
    process.env.SUPABASE_URL = "https://storage.example.test";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";
    process.env.SUPABASE_STORAGE_BUCKET = "event-images";
    globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { prefixes: string[] };
      storageDeleteRequests.push(body.prefixes);
      return new Response(null, { status: 200 });
    };

    try {
      const storagePrefix = "https://storage.example.test/storage/v1/object/public/event-images/";

      // Hanya URL gambar dari bucket event yang boleh dihapus.
      assert(
        getStorageObjectPath("https://images.unsplash.com/photo-1515187029135-18ee286d815b?w=200") === null,
        "URL gambar non-Supabase diabaikan saat penghapusan storage"
      );
      assert(
        getStorageObjectPath(`${storagePrefix}../rahasia.png`) === null,
        "Path yang keluar dari bucket ditolak"
      );
      assert(
        getStorageObjectPath(`${storagePrefix}events/contoh.png?v=1`) === "events/contoh.png",
        "Path objek storage diambil dari URL publik dengan benar"
      );
      assert(
        getStorageObjectPath(`${storagePrefix}events/%E0%A4%A`) === null,
        "URL dengan encoding path tidak valid ditolak"
      );

      const ownedObjectPath = `events/${crypto.randomUUID()}.png`;
      await query(
        `INSERT INTO event_storage_assets (object_path, owner_user_id)
         VALUES ($1, $2)`,
        [ownedObjectPath, testUserId]
      );
      const deletionEvent = await createEvent({
        title: "Test Event Hapus Gambar",
        description: "Deskripsi event uji penghapusan gambar storage.",
        date: "2027-12-01",
        time: "09:00 - 12:00 WIB",
        location: "Gedung Uji Hapus",
        latitude: -0.950505,
        longitude: 100.353183,
        category: "Seminar",
        organizer: "Panitia Uji Hapus",
        image: `${storagePrefix}${ownedObjectPath}`,
        status: "active",
        createdBy: testUserId,
      }, testUserId);
      createdTestIds.push(deletionEvent.id);
      const ownedAsset = await queryOne<{ event_id: string | null }>(
        "SELECT event_id FROM event_storage_assets WHERE object_path = $1",
        [ownedObjectPath]
      );
      assert(ownedAsset?.event_id === deletionEvent.id, "Upload milik pembuat dikaitkan ke event");

      const updatedObjectPath = `events/${crypto.randomUUID()}.png`;
      await query(
        `INSERT INTO event_storage_assets (object_path, owner_user_id)
         VALUES ($1, $2)`,
        [updatedObjectPath, testUserId]
      );
      await updateEvent(
        deletionEvent.id,
        { image: `${storagePrefix}${updatedObjectPath}` },
        { actorId: testUserId }
      );
      const updatedAsset = await queryOne<{ event_id: string | null }>(
        "SELECT event_id FROM event_storage_assets WHERE object_path = $1",
        [updatedObjectPath]
      );
      assert(updatedAsset?.event_id === deletionEvent.id, "Asset unggahan pemilik dikaitkan saat gambar event diperbarui");

      const foreignObjectPath = `events/${crypto.randomUUID()}.png`;
      await query(
        `INSERT INTO event_storage_assets (object_path, owner_user_id)
         VALUES ($1, $2)`,
        [foreignObjectPath, testUserId]
      );
      const foreignReferenceEvent = await createEvent({
        title: "Test Event Referensi Gambar Asing",
        description: "Event uji referensi object key milik user lain.",
        date: "2027-12-02",
        time: "09:00 - 12:00 WIB",
        location: "Gedung Uji Asing",
        latitude: -0.950505,
        longitude: 100.353183,
        category: "Seminar",
        organizer: "Panitia Uji Asing",
        image: `${storagePrefix}${foreignObjectPath}`,
        status: "active",
      }, testUser2Id);
      createdTestIds.push(foreignReferenceEvent.id);
      const foreignAsset = await queryOne<{ event_id: string | null }>(
        "SELECT event_id FROM event_storage_assets WHERE object_path = $1",
        [foreignObjectPath]
      );
      assert(foreignAsset?.event_id === null, "Event tidak dapat mengklaim upload milik user lain");
      await deleteEvent(foreignReferenceEvent.id);
      assert(storageDeleteRequests.length === 0, "Menghapus event dengan referensi asing tidak mengirim request hapus storage");

      const deleted = await deleteEvent(deletionEvent.id);
      assert(deleted, "deleteEvent menghapus event dari database");
      const remaining = await queryOne<{ id: string }>(`SELECT id FROM events WHERE id = $1`, [deletionEvent.id]);
      assert(!remaining, "Baris event benar-benar hilang setelah deleteEvent");
      assert(
        storageDeleteRequests.length === 1 &&
          storageDeleteRequests[0].length === 2 &&
          storageDeleteRequests[0].includes(ownedObjectPath) &&
          storageDeleteRequests[0].includes(updatedObjectPath),
        "Hanya object key yang terasosiasi dengan event yang dihapus dari storage"
      );
    } catch (err) {
      assert(false, "Hapus event beserta gambar storage", String(err));
    } finally {
      globalThis.fetch = originalFetch;
      if (originalStorageEnv.supabaseUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = originalStorageEnv.supabaseUrl;
      if (originalStorageEnv.publicSupabaseUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = originalStorageEnv.publicSupabaseUrl;
      if (originalStorageEnv.serviceRoleKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = originalStorageEnv.serviceRoleKey;
      if (originalStorageEnv.bucket === undefined) delete process.env.SUPABASE_STORAGE_BUCKET;
      else process.env.SUPABASE_STORAGE_BUCKET = originalStorageEnv.bucket;
    }

    // 4. Pengujian Persistensi Registrasi Tiket Event (Target 14 November)
    console.log("\n[4] Pengujian Persistensi Registrasi Tiket (PostgreSQL Server)");
    try {
      // 4A: Pendaftaran berhasil
      const regResult = await registerUserForEvent(testUserId, testEvt1Id);
      assert(
        !!regResult.ticket && regResult.ticket.ticketStatus === "active",
        "Pendaftaran pertama berhasil dan menghasilkan tiket aktif",
        regResult.ticket?.ticketId
      );
      assert(
        regResult.event.registeredCount === 1,
        "registered_count pada event bertambah menjadi 1"
      );

      // Verifikasi data tersimpan di tabel event_registrations
      const dbTicket = await queryOne<{ ticket_code: string; user_id: string }>(
        "SELECT ticket_code, user_id FROM event_registrations WHERE user_id = $1 AND event_id = $2",
        [testUserId, testEvt1Id]
      );
      assert(
        dbTicket?.ticket_code === regResult.ticket.ticketId,
        "Tiket tersimpan permanen di tabel event_registrations PostgreSQL"
      );

      // 4B: Duplikasi pendaftaran ditolak (Unique constraint)
      let duplicateCaught = false;
      try {
        await registerUserForEvent(testUserId, testEvt1Id);
      } catch (err) {
        if (err instanceof RegistrationError && err.statusCode === 409) {
          duplicateCaught = true;
        }
      }
      assert(duplicateCaught, "Pendaftaran duplikat ditolak dengan status 409 (Conflict)");

      let registeredEventDeleteBlocked = false;
      try {
        await deleteEvent(testEvt1Id);
      } catch (error) {
        registeredEventDeleteBlocked = error instanceof EventDeletionConflictError;
      }
      const retainedEvent = await queryOne<{ id: string }>(
        "SELECT id FROM events WHERE id = $1",
        [testEvt1Id]
      );
      const retainedTicket = await queryOne<{ id: string }>(
        "SELECT id FROM event_registrations WHERE event_id = $1 AND user_id = $2",
        [testEvt1Id, testUserId]
      );
      assert(
        registeredEventDeleteBlocked && !!retainedEvent && !!retainedTicket,
        "Hard delete ditolak dan event/tiket terdaftar tetap tersimpan"
      );

      // 4C: Pemilik event tidak dapat mendaftar ke event miliknya sendiri
      let creatorCaught = false;
      const ownEvent = await createEvent({
        title: "Event Buatan Sendiri",
        description: "Event yang dibuat oleh testUserId.",
        date: "2027-11-30",
        location: "UNP",
        latitude: -0.953505,
        longitude: 100.356183,
        category: "Seminar",
        organizer: "Panitia dengan nama berbeda",
        createdBy: testUserId,
        price: 0,
        quota: 50,
        status: "active",
      }, testUserId);
      createdTestIds.push(ownEvent.id);

      try {
        await registerUserForEvent(testUserId, ownEvent.id);
      } catch (err) {
        if (err instanceof RegistrationError && err.statusCode === 403) {
          creatorCaught = true;
        }
      }
      assert(creatorCaught, "Pembuat event ditolak saat mendaftar event sendiri dengan status 403 (Forbidden)");

      // 4C2: User dengan role admin tidak dapat mendaftar ke event apapun
      let adminCaught = false;
      const adminEmail = `test_admin_${Date.now()}@example.com`;
      const adminUser = await queryOne<{ id: string }>(
        `INSERT INTO users (name, email, university, password_hash, role)
         VALUES ($1, $2, $3, $4, 'admin')
         RETURNING id`,
        ["Admin Uji", adminEmail, "UNP Padang", "fakehash"]
      );
      if (adminUser) {
        createdUserIds.push(adminUser.id);
        try {
          await registerUserForEvent(adminUser.id, testEvt1Id);
        } catch (err) {
          if (err instanceof RegistrationError && err.statusCode === 403) {
            adminCaught = true;
          }
        }
      }
      assert(adminCaught, "Akun dengan role admin ditolak saat mendaftar event dengan status 403 (Forbidden)");

      // 4D: Kuota penuh ditolak secara atomik
      // User 1 mendaftar event kuota 1
      await registerUserForEvent(testUserId, limitedQuotaEvtId);
      let quotaFullCaught = false;
      try {
        // User 2 mencoba mendaftar event kuota 1 yang sudah penuh
        await registerUserForEvent(testUser2Id, limitedQuotaEvtId);
      } catch (err) {
        if (err instanceof RegistrationError && err.statusCode === 409) {
          quotaFullCaught = true;
        }
      }
      assert(quotaFullCaught, "Pendaftaran pada event kuota penuh ditolak dengan status 409 (Conflict)");

      // 4E: getUserRegistrations mengembalikan tiket terdaftar lengkap
      const userTickets = await getUserRegistrations(testUserId);
      assert(
        userTickets.length >= 2 && userTickets.some((t) => t.eventId === testEvt1Id),
        "getUserRegistrations mengembalikan tiket resmi user dari PostgreSQL"
      );
    } catch (err) {
      assert(false, "Pengujian registrasi tiket", String(err));
    }

    // 5. Pengujian Persistensi Wishlist & Notifikasi (Target 15 November)
    console.log("\n[5] Pengujian Persistensi Wishlist & Notifikasi (PostgreSQL Server)");
    try {
      // 5A: Toggle Wishlist Tambah
      const toggleAdd = await toggleUserWishlist(testUserId, testEvt1Id);
      assert(toggleAdd.isInWishlist === true, "toggleUserWishlist menambahkan event ke wishlist (isInWishlist: true)");

      const wishlistIds = await getUserWishlistEventIds(testUserId);
      assert(wishlistIds.includes(testEvt1Id), "ID event tersimpan di tabel user_wishlists");

      const wishlistEvents = await getUserWishlistEvents(testUserId);
      assert(
        wishlistEvents.some((e) => e.id === testEvt1Id),
        "getUserWishlistEvents mengembalikan data event lengkap dari PostgreSQL"
      );

      // Verifikasi isolasi: Wishlist User 1 tidak muncul pada User 2
      const user2Wishlist = await getUserWishlistEventIds(testUser2Id);
      assert(
        !user2Wishlist.includes(testEvt1Id),
        "Wishlist terisolasi antar pengguna (User 2 tidak memiliki wishlist User 1)"
      );

      // 5B: Toggle Wishlist Hapus
      const toggleRemove = await toggleUserWishlist(testUserId, testEvt1Id);
      assert(toggleRemove.isInWishlist === false, "toggleUserWishlist menghapus event dari wishlist saat ditekan lagi");

      const wishlistAfterRemove = await getUserWishlistEventIds(testUserId);
      assert(
        !wishlistAfterRemove.includes(testEvt1Id),
        "Event terhapus permanen dari tabel user_wishlists"
      );

      // 5C: Event tidak aktif otomatis keluar dari wishlist
      await toggleUserWishlist(testUserId, testEvt2Id);
      assert(
        (await getUserWishlistEventIds(testUserId)).includes(testEvt2Id),
        "Event aktif dapat diwishlist sebelum statusnya berubah"
      );

      // Event tidak aktif tidak boleh ditambahkan ke wishlist.
      await toggleUserWishlist(testUserId, testEvt2Id);
      await updateEvent(testEvt2Id, { status: "pending_review" });
      let rejectedAdd = false;
      try {
        await toggleUserWishlist(testUserId, testEvt2Id);
      } catch {
        rejectedAdd = true;
      }
      assert(rejectedAdd, "Event tidak aktif ditolak saat ditambahkan ke wishlist");

      // Event yang sudah ada di wishlist lalu menjadi pending_review harus hilang.
      await updateEvent(testEvt2Id, { status: "active" });
      await toggleUserWishlist(testUserId, testEvt2Id);
      assert(
        (await getUserWishlistEventIds(testUserId)).includes(testEvt2Id),
        "Event kembali ada di wishlist setelah statusnya aktif lagi"
      );

      await updateEvent(testEvt2Id, { status: "pending_review" });
      assert(
        !(await getUserWishlistEventIds(testUserId)).includes(testEvt2Id),
        "Event yang statusnya berubah menjadi pending_review otomatis hilang dari wishlist"
      );

      // Event yang sudah terlanjur ada di wishlist pun ikut dibersihkan langsung oleh DB.
      await updateEvent(testEvt2Id, { status: "active" });
      await toggleUserWishlist(testUserId, testEvt2Id);
      await query(`UPDATE events SET status = 'cancelled' WHERE id = $1`, [testEvt2Id]);
      const cleaned = await removeInactiveEventsFromWishlists();
      assert(cleaned >= 1, "removeInactiveEventsFromWishlists membersihkan event tidak aktif");
      assert(
        !(await getUserWishlistEventIds(testUserId)).includes(testEvt2Id),
        "Event batal/selesai dibersihkan dari wishlist semua pengguna"
      );
      await updateEvent(testEvt2Id, { status: "active" });

      // 5D: Preferensi Notifikasi
      const defaultPrefs = await getUserNotificationPreferences(testUserId);
      assert(
        defaultPrefs.reminderEvent === true && defaultPrefs.updateEvent === true,
        "getUserNotificationPreferences mengembalikan preferensi default (reminderEvent: true)"
      );

      // Perbarui preferensi
      const updatedPrefs = await updateUserNotificationPreferences(testUserId, {
        reminderEvent: false,
        updateEvent: true,
        generalInfo: true,
      });
      assert(
        updatedPrefs.reminderEvent === false && updatedPrefs.generalInfo === true,
        "updateUserNotificationPreferences berhasil memperbarui pengaturan di PostgreSQL"
      );

      // Verifikasi persistensi setelah pembacaan ulang
      const reloadedPrefs = await getUserNotificationPreferences(testUserId);
      assert(
        reloadedPrefs.reminderEvent === false && reloadedPrefs.generalInfo === true,
        "Preferensi notifikasi tetap tersimpan di server saat dibaca ulang"
      );
    } catch (err) {
      assert(false, "Pengujian wishlist & notifikasi", String(err));
    }

    // 6. Pengujian Input Validation Zod (Target 16 November)
    console.log("\n[6] Pengujian Validasi Input Menggunakan Zod");
    try {
      // 6A: Register dengan email format salah
      const reqBadEmail = new NextRequest("http://localhost:3000/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          name: "Budi Santoso",
          email: "budi-bukan-email",
          university: "UNP",
          password: "password123",
        }),
      });
      const resBadEmail = await registerRoute(reqBadEmail);
      assert(resBadEmail.status === 400, "Zod menolak email format salah pada registrasi (HTTP 400)");

      // 6B: Register dengan password kurang dari 8 karakter
      const reqShortPass = new NextRequest("http://localhost:3000/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          name: "Budi Santoso",
          email: "budi@example.com",
          university: "UNP",
          password: "123",
        }),
      });
      const resShortPass = await registerRoute(reqShortPass);
      assert(resShortPass.status === 400, "Zod menolak kata sandi kurang dari 8 karakter (HTTP 400)");

      // 6C: Login dengan email kosong
      const reqEmptyLogin = new NextRequest("http://localhost:3000/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: "", password: "" }),
      });
      const resEmptyLogin = await loginRoute(reqEmptyLogin);
      assert(resEmptyLogin.status === 400, "Zod menolak login dengan field kosong (HTTP 400)");
    } catch (err) {
      assert(false, "Pengujian validasi Zod", String(err));
    }

    // 7. Pengujian Rate Limiting (Target 16 November)
    console.log("\n[7] Pengujian Rate Limiting pada Endpoint Autentikasi");
    const testKey = `integration:auth-login:${Date.now()}:${Math.random()}`;
    try {
      await resetRateLimit(testKey);

      const burstResults = await Promise.all(
        Array.from({ length: 10 }, () => checkRateLimit(testKey, 5, 60_000))
      );
      const allowedCount = burstResults.filter((result) => result.success).length;
      const exceededResult = burstResults.find((result) => !result.success);
      assert(
        allowedCount === 5 && !!exceededResult && exceededResult.remaining === 0,
        "Limiter PostgreSQL mengizinkan tepat lima request dalam burst paralel antar-instance"
      );
      assert(
        !!exceededResult && exceededResult.retryAfterSeconds > 0,
        "Menyediakan durasi tunggu retryAfterSeconds yang valid"
      );

      if (!testEvt1Id) throw new Error("Event uji belum tersedia untuk menguji recovery email.");
      const emailOutbox = await queryOne<{ id: string }>(
        `INSERT INTO event_lifecycle_email_outbox (
           event_id, email_type, recipient_email, recipient_name, event_title,
           event_ends_at, event_time_zone, status, attempt_count, locked_until
         )
         VALUES ($1, 'test_delivery', 'test@example.com', 'Test User', 'Test Event',
                 CURRENT_TIMESTAMP, 'Asia/Jakarta', 'sending', 1, CURRENT_TIMESTAMP + INTERVAL '30 minutes')
         RETURNING id`,
        [testEvt1Id]
      );
      if (!emailOutbox) throw new Error("Gagal membuat data uji outbox email.");
      const testEmailJob: LifecycleEmailRow = {
        id: emailOutbox.id,
        event_id: testEvt1Id,
        recipient_email: "test@example.com",
        recipient_name: "Test User",
        event_title: "Test Event",
        event_ends_at: new Date(),
        event_time_zone: "Asia/Jakarta",
        attempt_count: 1,
      };
      const retryStatus = await deliverLifecycleReminder(testEmailJob, async () => {
        throw new EmailDeliveryError("Temporary test failure", "retry");
      });
      const retriedRow = await queryOne<{ status: string; attempt_count: number }>(
        "SELECT status, attempt_count FROM event_lifecycle_email_outbox WHERE id = $1",
        [emailOutbox.id]
      );
      assert(
        retryStatus === "retry" && retriedRow?.status === "retry" && retriedRow.attempt_count === 1,
        "Kegagalan transient tersimpan sebagai retry tanpa kehilangan attempt"
      );
      await query(
        `UPDATE event_lifecycle_email_outbox
         SET status = 'sending', attempt_count = 2, locked_until = CURRENT_TIMESTAMP + INTERVAL '30 minutes'
         WHERE id = $1`,
        [emailOutbox.id]
      );
      const recoveryStatus = await deliverLifecycleReminder(
        { ...testEmailJob, attempt_count: 2 },
        async () => "test-provider-message-id"
      );
      const recoveredRow = await queryOne<{ status: string; provider_message_id: string | null }>(
        "SELECT status, provider_message_id FROM event_lifecycle_email_outbox WHERE id = $1",
        [emailOutbox.id]
      );
      const emailAttempts = await query<{ attempt_number: number; outcome: string }>(
        `SELECT attempt_number, outcome
         FROM event_lifecycle_email_attempts
         WHERE outbox_id = $1
         ORDER BY attempt_number`,
        [emailOutbox.id]
      );
      assert(
        recoveryStatus === "sent" &&
          recoveredRow?.status === "sent" &&
          recoveredRow.provider_message_id === "test-provider-message-id" &&
          emailAttempts.length === 2 &&
          emailAttempts[0].outcome === "retry" &&
          emailAttempts[1].outcome === "sent",
        "Retry sukses menyelesaikan outbox dan kedua hasil delivery tercatat"
      );

      const staleOutbox = await queryOne<{ id: string }>(
        `INSERT INTO event_lifecycle_email_outbox (
           event_id, email_type, recipient_email, recipient_name, event_title,
           event_ends_at, event_time_zone, status, attempt_count, locked_until
         )
         VALUES ($1, 'test_interrupted_delivery', 'test@example.com', 'Test User', 'Test Event',
                 CURRENT_TIMESTAMP, 'Asia/Jakarta', 'sending', 1, CURRENT_TIMESTAMP - INTERVAL '1 minute')
         RETURNING id`,
        [testEvt1Id]
      );
      if (!staleOutbox) throw new Error("Gagal membuat data uji recovery cron.");
      const recoveredCount = await recoverStaleLifecycleEmails([staleOutbox.id]);
      const staleRow = await queryOne<{ status: string; outcome: string }>(
        `SELECT o.status, a.outcome
         FROM event_lifecycle_email_outbox o
         JOIN event_lifecycle_email_attempts a ON a.outbox_id = o.id
         WHERE o.id = $1`,
        [staleOutbox.id]
      );
      assert(
        recoveredCount === 1 &&
          staleRow?.status === "needs_review" &&
          staleRow.outcome === "needs_review",
        "Job yang terhenti dipulihkan dan hasil ambigu tercatat tanpa retry buta"
      );

    } catch (err) {
      assert(false, "Pengujian rate limiting", String(err));
    } finally {
      await resetRateLimit(testKey);
    }

    // 8. Pengujian Route Handlers
    console.log("\n[8] Pengujian Route Handlers REST API Terhubung ke Database");
    try {
      // GET /api/events
      const reqGet = new NextRequest("http://localhost:3000/api/events");
      const resGet = await getEventsRoute(reqGet);
      assert(resGet.status === 200, "GET /api/events mengembalikan status 200");

      // GET /api/events/[id]
      const reqGetDetail = new NextRequest(`http://localhost:3000/api/events/${testEvt1Id}`);
      const resGetDetail = await getEventByIdRoute(reqGetDetail, {
        params: Promise.resolve({ id: testEvt1Id }),
      });
      assert(resGetDetail.status === 200, "GET /api/events/[id] mengembalikan detail record dari server");

      // GET /api/events/[id] Not Found -> 404
      const reqGet404 = new NextRequest("http://localhost:3000/api/events/id-palsu-9999");
      const resGet404 = await getEventByIdRoute(reqGet404, {
        params: Promise.resolve({ id: "id-palsu-9999" }),
      });
      assert(resGet404.status === 404, "GET /api/events/[id] ID tidak ditemukan menghasilkan status 404");

      // POST /api/events tanpa auth -> 401
      const reqPostUnauth = new NextRequest("http://localhost:3000/api/events", {
        method: "POST",
        body: JSON.stringify({
          title: "Workshop Cloud Computing",
          description: "Pelatihan infrastruktur modern.",
        }),
      });
      const resPostUnauth = await postEventRoute(reqPostUnauth);
      assert(resPostUnauth.status === 401, "POST /api/events tanpa autentikasi menghasilkan status 401 (Unauthorized)");
    } catch (err) {
      assert(false, "Route handler testing", String(err));
    }
  } finally {
    // 9. Pembersihan Data Uji
    console.log("\n[9] Pembersihan Data Uji dari Database");
    if (createdTestIds.length > 0) {
      await query(
        `DELETE FROM event_lifecycle_email_attempts
         WHERE outbox_id IN (
           SELECT id FROM event_lifecycle_email_outbox WHERE event_id = ANY($1::varchar[])
         )`,
        [createdTestIds]
      );
      await query(
        `DELETE FROM event_lifecycle_email_outbox WHERE event_id = ANY($1::varchar[])`,
        [createdTestIds]
      );
      await query(
        `DELETE FROM events WHERE id = ANY($1::varchar[])`,
        [createdTestIds]
      );
      console.log(`  ✓ Seluruh data event uji (${createdTestIds.length} record) telah dibersihkan.`);
    }

    if (createdUserIds.length > 0) {
      await query(
        `DELETE FROM users WHERE id = ANY($1::uuid[])`,
        [createdUserIds]
      );
      console.log(`  ✓ Seluruh data user uji (${createdUserIds.length} record) telah dibersihkan.`);
    }

    await getPool().end();
  }

  console.log("\n====================================================");
  console.log(`HASIL AKHIR: ${passedCount} LULUS, ${failedCount} GAGAL`);
  console.log("====================================================");

  if (failedCount > 0) {
    process.exit(1);
  } else {
    console.log("Semua pengujian integrasi PostgreSQL Database Server & Fitur Week 5 berhasil 100%!");
    process.exit(0);
  }
}

runTests();
