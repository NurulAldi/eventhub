"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  apiDeleteEvent,
  apiGetEventById,
  apiGetUserRegistrations,
  apiGetUserSubmissions,
  apiGetWishlist,
  apiGetNotificationPreferences,
  apiUpdateNotificationPreferences,
} from "@/lib/api";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useAuth } from "@/context/AuthContext";
import { RegisteredEvent, Event } from "@/types";
import {
  getWishlistIds,
  getWishlistMutationSeq,
  hasPendingWishlistWrites,
  subscribeToWishlist,
  subscribeToWishlistError,
  toggleWishlist,
  writeWishlistIds,
} from "@/lib/wishlist";
import { getEventLifecycleStatus } from "@/lib/event-lifecycle";
import {
  effectiveArchiveExpiresAt,
  effectiveListingExpiresAt,
  getExtensionEligibility,
} from "@/lib/monetization/listing";
import {
  getRegisteredTickets,
  saveRegisteredTickets,
  subscribeToTickets,
} from "@/lib/tickets";
import { getSubmittedEvents, saveSubmittedEvents } from "@/lib/submissions";

export default function ProfilePage() {
  const router = useRouter();
  const { user: authUser, isLoading: isAuthLoading, updateProfile } = useAuth();

  const [isProfileLoading, setIsProfileLoading] = useState(true);
  const [registeredEvents, setRegisteredEvents] = useState<RegisteredEvent[]>([]);

  // State Tabs
  const [activeTab, setActiveTab] = useState<"registered" | "saved">("saved");
  const [selectedTicket, setSelectedTicket] = useState<RegisteredEvent | null>(null);
  const [savedEvents, setSavedEvents] = useState<Event[]>([]);
  const [submittedEvents, setSubmittedEvents] = useState<Event[]>([]);
  const [deleteEventTarget, setDeleteEventTarget] = useState<Event | null>(null);
  const [deleteEventStep, setDeleteEventStep] = useState<1 | 2>(1);
  const [isDeletingEvent, setIsDeletingEvent] = useState(false);
  const [deleteEventError, setDeleteEventError] = useState<string | null>(null);
  const [submissionFeedback, setSubmissionFeedback] = useState<string | null>(null);
  const [showAllSubmissions, setShowAllSubmissions] = useState(false);
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setNowMs(Date.now()), 0);
    return () => window.clearTimeout(timer);
  }, []);
  const [registeredEventStatuses, setRegisteredEventStatuses] = useState<Record<string, Event["status"]>>({});

  // Notification Preferences State (Persistensi PostgreSQL)
  const [notificationPrefs, setNotificationPrefs] = useState<{
    reminderEvent: boolean;
    updateEvent: boolean;
    generalInfo: boolean;
  }>({
    reminderEvent: true,
    updateEvent: true,
    generalInfo: false,
  });

  // Edit Profile States
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editUniversity, setEditUniversity] = useState("");
  const [editAvatarFile, setEditAvatarFile] = useState<File | null>(null);
  const [editAvatarPreview, setEditAvatarPreview] = useState("");
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isClosingEditModal, setIsClosingEditModal] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null);
  const [wishlistError, setWishlistError] = useState<string | null>(null);
  const [savingPrefs, setSavingPrefs] = useState<Record<string, boolean>>({});
  const [isPrefsLoaded, setIsPrefsLoaded] = useState(false);
  const [isLoadingPrefs, setIsLoadingPrefs] = useState(false);
  const [prefError, setPrefError] = useState<string | null>(null);
  const savedEventsCacheRef = useRef<Map<string, Event>>(new Map());
  const editCloseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (editCloseTimerRef.current !== null) {
        window.clearTimeout(editCloseTimerRef.current);
        editCloseTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isAuthLoading && !authUser) router.replace("/login");
  }, [authUser, isAuthLoading, router]);

  useEffect(() => {
    if (isAuthLoading || !authUser) return;

    let isMounted = true;
    const userId = authUser.id;

    async function loadSavedEventsAndSubmissions() {
      try {
        const seqAtStart = getWishlistMutationSeq();
        const wishlistRes = await apiGetWishlist();
        if (!isMounted) return;

        if (getWishlistMutationSeq() === seqAtStart && !hasPendingWishlistWrites()) {
          writeWishlistIds(userId, wishlistRes.ids);
        }

        const serverEvents = new Map(
          wishlistRes.events.map((event) => [event.id, event])
        );

        const initialIds = getWishlistIds(userId);
        if (serverEvents.size > 0) {
          serverEvents.forEach((evt, id) => savedEventsCacheRef.current.set(id, evt));
          setSavedEvents(
            initialIds
              .map((eventId) => serverEvents.get(eventId))
              .filter((event): event is Event => event !== undefined)
          );
        }

        await Promise.all(
          initialIds.map(async (eventId) => {
            if (serverEvents.has(eventId)) return;
            try {
              const event = await apiGetEventById(eventId);
              serverEvents.set(event.id, event);
            } catch {
              // Event yang tidak lagi tersedia tidak ditampilkan.
            }
          })
        );

        if (isMounted) {
          const latestIds = getWishlistIds(userId);
          serverEvents.forEach((evt, id) => savedEventsCacheRef.current.set(id, evt));
          setSavedEvents(
            latestIds
              .map((eventId) => serverEvents.get(eventId))
              .filter((event): event is Event => event !== undefined)
          );
        }
      } catch (error) {
        console.error("Gagal memuat event tersimpan:", error);

        const localWishlistIds = getWishlistIds(userId);
        const localEvents = await Promise.all(
          localWishlistIds.map(async (eventId) => {
            try {
              return await apiGetEventById(eventId);
            } catch {
              return null;
            }
          })
        );

        if (isMounted) {
          setSavedEvents(localEvents.filter((event): event is Event => event !== null));
        }
      }
    }

    void loadSavedEventsAndSubmissions();
    void (async () => {
      try {
        const submissions = await apiGetUserSubmissions();
        if (isMounted) {
          setSubmittedEvents(submissions);
          saveSubmittedEvents(userId, submissions);
        }
      } catch (error) {
        console.error("Gagal memuat pengajuan event:", error);
        if (isMounted) {
          const cachedSubmissions = getSubmittedEvents(userId);
          setSubmittedEvents(cachedSubmissions);
        }
      }
    })();
    const unsubscribeWishlist = subscribeToWishlist(() => {
      if (!isMounted) return;
      const latestIds = getWishlistIds(userId);
      setSavedEvents((prev) => {
        prev.forEach((event) => savedEventsCacheRef.current.set(event.id, event));
        return latestIds
          .map((id) => savedEventsCacheRef.current.get(id))
          .filter((event): event is Event => event !== undefined);
      });
    });
    const unsubscribeWishlistError = subscribeToWishlistError((message) => {
      if (isMounted) setWishlistError(message);
    });

    return () => {
      isMounted = false;
      unsubscribeWishlist();
      unsubscribeWishlistError();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser?.id, isAuthLoading]);

  const loadNotificationPrefs = useCallback(async (isActive?: () => boolean) => {
    setIsLoadingPrefs(true);
    setPrefError(null);
    try {
      const prefs = await Promise.race([
        apiGetNotificationPreferences(),
        new Promise<never>((_, reject) =>
          window.setTimeout(() => reject(new Error("Permintaan data profil terlalu lama.")), 8000)
        ),
      ]);
      if (prefs && (!isActive || isActive())) {
        setNotificationPrefs({
          reminderEvent: prefs.reminderEvent,
          updateEvent: prefs.updateEvent,
          generalInfo: prefs.generalInfo,
        });
        setIsPrefsLoaded(true);
      }
    } catch (err) {
      console.error("Gagal memuat preferensi notifikasi:", err);
      if (!isActive || isActive()) {
        setPrefError("Gagal memuat preferensi notifikasi.");
      }
    } finally {
      if (!isActive || isActive()) {
        setIsLoadingPrefs(false);
      }
    }
  }, []);

  useEffect(() => {
    const authenticatedUser = authUser;
    if (isAuthLoading || !authenticatedUser) return;
    let isMounted = true;
    const userId = authenticatedUser.id;
    const userName = authenticatedUser.name || "";

    function withTimeout<T>(promise: Promise<T>, timeoutMs = 8000): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const timerId = window.setTimeout(() => {
          reject(new Error("Permintaan data profil terlalu lama."));
        }, timeoutMs);
        promise.then(
          (val) => {
            window.clearTimeout(timerId);
            resolve(val);
          },
          (err) => {
            window.clearTimeout(timerId);
            reject(err);
          }
        );
      });
    }

    let loadSeq = 0;

    async function loadProfileEvents() {
      const seq = ++loadSeq;
      try {
        const storedTickets = getRegisteredTickets(userId);
        if (isMounted && seq === loadSeq) {
          setRegisteredEvents(storedTickets);
          setIsProfileLoading(false);
        }

        // Ambil tiket resmi dari PostgreSQL
        const serverTickets = await withTimeout(apiGetUserRegistrations()).catch(() => getRegisteredTickets(userId));
        if (!isMounted || seq !== loadSeq) return;
        const tickets = serverTickets;

        const ticketResults = await Promise.allSettled(
          tickets.map(async (ticket) => {
            try {
              return await withTimeout(apiGetEventById(ticket.eventId));
            } catch (err) {
              if (err instanceof Error && err.message === "Event tidak ditemukan.") return null;
              throw err;
            }
          })
        );
        if (!isMounted || seq !== loadSeq) return;

        const resolvedTicketEntries = ticketResults
          .map((result, index) => ({
            status: result.status,
            event: result.status === "fulfilled" ? result.value : undefined,
            ticket: tickets[index],
          }))
          // Hanya buang tiket jika event benar-benar tidak ditemukan (404 -> fulfilled with null).
          .filter((entry) => !(entry.status === "fulfilled" && entry.event === null));

        // Hapus tiket jika event diselenggarakan oleh pengguna itu sendiri
        const ownEventTicketIds = resolvedTicketEntries
          .filter(
            ({ event }) =>
              event != null &&
              (event.createdBy === userId ||
                (!event.createdBy && event.organizer.trim().toLowerCase() === userName.trim().toLowerCase()))
          )
          .map(({ ticket }) => ticket.eventId);

        const allowedTicketEntries = resolvedTicketEntries.filter(
          (entry) => !ownEventTicketIds.includes(entry.ticket.eventId)
        );
        if (!isMounted || seq !== loadSeq) return;
        saveRegisteredTickets(
          userId,
          allowedTicketEntries.map((entry) => entry.ticket),
          { notify: false }
        );

        if (isMounted && seq === loadSeq) {
          setRegisteredEvents(allowedTicketEntries.map((entry) => entry.ticket));
          setRegisteredEventStatuses(
            Object.fromEntries(
              allowedTicketEntries.map(({ ticket, event }) => [ticket.eventId, event?.status])
            )
          );
        }
      } catch (err) {
        console.error("Gagal memuat data profil:", err);
      } finally {
        if (isMounted && seq === loadSeq) setIsProfileLoading(false);
      }
    }

    void loadProfileEvents();
    void Promise.resolve().then(() => {
      if (isMounted) void loadNotificationPrefs(() => isMounted);
    });
    const unsubscribeTickets = subscribeToTickets(() => {
      if (isMounted) void loadProfileEvents();
    });
    return () => {
      isMounted = false;
      unsubscribeTickets();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser?.id, isAuthLoading]);

  const handleTogglePref = async (key: "reminderEvent" | "updateEvent" | "generalInfo") => {
    if (!isPrefsLoaded || savingPrefs[key]) return;
    const nextVal = !notificationPrefs[key];
    setPrefError(null);
    setSavingPrefs((prev) => ({ ...prev, [key]: true }));
    setNotificationPrefs((prev) => {
      const updated = { ...prev, [key]: nextVal };
      if (authUser?.id && typeof window !== "undefined") {
        localStorage.setItem(
          `eventhub_notification_prefs_${authUser.id}`,
          JSON.stringify({ reminderEvent: updated.reminderEvent, updateEvent: updated.updateEvent })
        );
      }
      return updated;
    });
    try {
      await apiUpdateNotificationPreferences({ [key]: nextVal });
    } catch (err) {
      console.error("Gagal memperbarui preferensi notifikasi:", err);
      setPrefError("Gagal menyimpan preferensi notifikasi. Silakan coba lagi.");
      setNotificationPrefs((prev) => {
        const reverted = { ...prev, [key]: !nextVal };
        if (authUser?.id && typeof window !== "undefined") {
          localStorage.setItem(
            `eventhub_notification_prefs_${authUser.id}`,
            JSON.stringify({ reminderEvent: reverted.reminderEvent, updateEvent: reverted.updateEvent })
          );
        }
        return reverted;
      });
    } finally {
      setSavingPrefs((prev) => ({ ...prev, [key]: false }));
    }
  };

  const APPROVED_SUBMISSION_STATUSES = new Set(["active", "published", "approved", "completed", "cancelled"]);
  const approvedSubmissions = submittedEvents.filter((item) =>
    APPROVED_SUBMISSION_STATUSES.has(item.status || "")
  );
  const pendingSubmissions = submittedEvents.filter(
    (item) => !APPROVED_SUBMISSION_STATUSES.has(item.status || "")
  );
  const latestPendingSubmission = pendingSubmissions[0] || null;
  const submissionStatus = latestPendingSubmission?.status || "pending_review";
  const submissionStatusLabels: Record<string, string> = {
    pending_review: "Menunggu Review",
    needs_revision: "Perlu Perbaikan",
    rejected: "Ditolak",
    active: "Aktif",
    published: "Aktif",
    approved: "Disetujui",
    completed: "Selesai",
    cancelled: "Dibatalkan",
  };
  const submissionStatusColors: Record<string, string> = {
    pending_review: "bg-amber-100 text-amber-800",
    needs_revision: "bg-orange-100 text-orange-800",
    rejected: "bg-red-100 text-red-800",
    active: "bg-emerald-100 text-emerald-800",
    published: "bg-emerald-100 text-emerald-800",
    approved: "bg-emerald-100 text-emerald-800",
    completed: "bg-[#EAE2D4] text-[#29374A]",
    cancelled: "bg-rose-100 text-rose-800",
  };

  const avatarBlobUrlRef = useRef<string | null>(null);

  const revokeAvatarBlobUrl = () => {
    if (avatarBlobUrlRef.current) {
      URL.revokeObjectURL(avatarBlobUrlRef.current);
      avatarBlobUrlRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      revokeAvatarBlobUrl();
    };
  }, []);

  const closeEditModal = () => {
    if (isSavingProfile) return;
    if (editCloseTimerRef.current !== null) {
      window.clearTimeout(editCloseTimerRef.current);
      editCloseTimerRef.current = null;
    }
    setIsClosingEditModal(false);
    revokeAvatarBlobUrl();
    setIsEditModalOpen(false);
  };

  const openEditModal = () => {
    if (!authUser) return;
    if (editCloseTimerRef.current !== null) {
      window.clearTimeout(editCloseTimerRef.current);
      editCloseTimerRef.current = null;
    }
    setIsClosingEditModal(false);
    revokeAvatarBlobUrl();
    setEditName(authUser.name || "");
    setEditEmail(authUser.email || "");
    setEditUniversity(authUser.university || "");
    setEditAvatarFile(null);
    setEditAvatarPreview(authUser.avatarUrl || "");
    setProfileError(null);
    setProfileSuccess(null);
    setIsEditModalOpen(true);
  };

  const handleAvatarFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setProfileError("Ukuran foto maksimal 5 MB.");
      e.target.value = "";
      return;
    }
    revokeAvatarBlobUrl();
    setEditAvatarFile(file);
    const objectUrl = URL.createObjectURL(file);
    avatarBlobUrlRef.current = objectUrl;
    setEditAvatarPreview(objectUrl);
    setProfileError(null);
    e.target.value = "";
  };

  const handleRemoveAvatar = () => {
    revokeAvatarBlobUrl();
    setEditAvatarFile(null);
    setEditAvatarPreview("");
  };

  const uploadOrConvertAvatar = async (file: File): Promise<string> => {
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("purpose", "profile");
      const res = await fetch("/api/uploads", { method: "POST", body: formData });
      if (res.ok) {
        const data = await res.json();
        if (data.url) return data.url;
      }
    } catch {
      // Fallback ke data URL jika upload storage gagal / belum dikonfigurasi
    }

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUser || isSavingProfile || isClosingEditModal) return;
    if (!editName.trim()) {
      setProfileError("Nama lengkap wajib diisi.");
      return;
    }
    if (!editEmail.trim()) {
      setProfileError("Email wajib diisi.");
      return;
    }
    if (authUser.role === "user" && !editUniversity.trim()) {
      setProfileError("Universitas / instansi wajib diisi.");
      return;
    }

    setIsSavingProfile(true);
    setProfileError(null);
    setProfileSuccess(null);

    try {
      let finalAvatarUrl: string | null = null;

      if (editAvatarFile) {
        finalAvatarUrl = await uploadOrConvertAvatar(editAvatarFile);
      } else if (editAvatarPreview) {
        finalAvatarUrl = authUser.avatarUrl || null;
      } else {
        finalAvatarUrl = null;
      }

      const emailChanged = editEmail.trim().toLowerCase() !== authUser.email.toLowerCase();
      await updateProfile({
        name: editName.trim(),
        ...(emailChanged ? { email: editEmail.trim() } : {}),
        university: editUniversity.trim() || null,
        avatarUrl: finalAvatarUrl,
      });
      setEditAvatarFile(null);

      setProfileSuccess(
        emailChanged
          ? `Profil diperbarui. Tautan verifikasi telah dikirim ke ${editEmail.trim()}; email akun akan berubah setelah diverifikasi.`
          : "Profil berhasil diperbarui!"
      );
      if (!emailChanged) {
        setIsClosingEditModal(true);
        if (editCloseTimerRef.current !== null) {
          window.clearTimeout(editCloseTimerRef.current);
        }
        editCloseTimerRef.current = window.setTimeout(() => {
          editCloseTimerRef.current = null;
          setIsClosingEditModal(false);
          setProfileSuccess(null);
          revokeAvatarBlobUrl();
          setIsEditModalOpen(false);
        }, 1000);
      }
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : "Gagal menyimpan perubahan profil.");
    } finally {
      setIsSavingProfile(false);
    }
  };

  if (isAuthLoading || !authUser || isProfileLoading) {
    return (
      <div className="flex-1 max-w-7xl w-full mx-auto px-6 lg:px-16 py-10 flex flex-col gap-8 bg-[#F7F4EE]">
        <div className="bg-[#FFFCF6] border border-[#E4DCCF] rounded-xl p-6 sm:p-8 animate-pulse">
          <div className="h-6 w-48 rounded bg-[#E4DCCF]" />
          <div className="mt-3 h-4 w-72 rounded bg-[#F0E9DC]" />
        </div>
        <div className="bg-[#FFFCF6] border border-[#E4DCCF] rounded-xl p-6 animate-pulse">
          <div className="h-5 w-56 rounded bg-[#E4DCCF]" />
          <div className="mt-5 h-24 rounded bg-[#F0E9DC]" />
          <div className="mt-4 h-24 rounded bg-[#F0E9DC]" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 max-w-7xl w-full mx-auto px-6 lg:px-16 py-10 flex flex-col gap-8 bg-[#F7F4EE]">
      {/* Profile Header Card - Matching profil.html */}
      <div className="card-royal border rounded-xl p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 shadow-sm">
        <div className="flex items-center gap-5 sm:gap-6">
          <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full overflow-hidden border-2 border-[#E4DCCF] bg-[#315E9E] text-white font-bold text-3xl flex items-center justify-center shrink-0 relative shadow-sm">
            {authUser.avatarUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={authUser.avatarUrl}
                alt={authUser.name}
                className="w-full h-full object-cover"
              />
            ) : (
              <span>
                {authUser.name.slice(0, 2).toUpperCase()}
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-extrabold card-heading-royal">
                {authUser.name}
              </h1>
              {authUser.role === "user" && (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                  Pengguna
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-[#6F7580]">
              {authUser.email}
            </p>
            <p className="text-xs text-[#6F7580] font-medium">
              {authUser.university || "Universitas belum diisi"}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 self-start sm:self-auto">
          <button
            type="button"
            onClick={openEditModal}
            className="px-4 py-2.5 bg-[#FFFCF6] border border-[#E4DCCF] hover:bg-[#F0E9DC] text-[#29374A] font-semibold text-xs sm:text-sm rounded-md transition cursor-pointer flex items-center gap-2 shadow-xs"
          >
            <svg className="w-4 h-4 text-[#29374A]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
            </svg>
            Edit Profil
          </button>

          {authUser?.role !== "admin" && (
            <Link
              href="/langganan"
              className="px-4 py-2.5 bg-[#315E9E] hover:bg-[#244777] text-white font-semibold text-xs sm:text-sm rounded-md transition cursor-pointer flex items-center gap-2 shadow-xs"
              title={
                authUser?.postingAccess?.active
                  ? "Beli lagi untuk memperpanjang durasi hak posting Anda"
                  : "Beli hak posting untuk mengajukan event"
              }
            >
              <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              Beli Hak Posting
            </Link>
          )}

          {authUser?.role === "admin" && (
            <Link
              href="/dashboard"
              className="px-4 py-2.5 bg-[#315E9E] text-white font-semibold text-xs sm:text-sm rounded-md hover:bg-[#244777] transition cursor-pointer shadow-xs"
            >
              Masuk ke Dashboard Admin &rarr;
            </Link>
          )}
        </div>
      </div>

      {/* Pengajuan Belum Disetujui / Menunggu Review */}
      {latestPendingSubmission && (
        <section className="card-coral border rounded-xl p-6 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#92959C]">Pengajuan Event Terakhir</span>
              <h2 className="mt-1 text-base font-bold card-heading-coral">{latestPendingSubmission.title}</h2>
              <p className="mt-1 text-xs text-[#6F7580]">
                {submissionStatus === "rejected"
                  ? "Pengajuan ini ditolak oleh admin."
                  : "Event/informasi belum tampil di katalog sebelum disetujui admin."}
              </p>
            </div>
            <span className={`w-fit px-3 py-1 rounded-full text-xs font-bold ${submissionStatusColors[submissionStatus] || "bg-[#F0E9DC] text-[#29374A]"}`}>
              {submissionStatusLabels[submissionStatus] || submissionStatus}
            </span>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {submissionStatus === "rejected" && (
              <Link
                href={`/event/${encodeURIComponent(latestPendingSubmission.id)}`}
                className="inline-flex w-fit px-4 py-2 bg-[#315E9E] text-white text-xs font-bold rounded-md hover:bg-[#244777] transition"
              >
                Lihat Detail Pengajuan
              </Link>
            )}
            {["needs_revision", "pending_review"].includes(submissionStatus) && (
              <Link
                href={`/pengajuan-event?edit=${encodeURIComponent(latestPendingSubmission.id)}`}
                className="inline-flex w-fit px-4 py-2 bg-[#315E9E] text-white text-xs font-bold rounded-md hover:bg-[#244777] transition"
              >
                {submissionStatus === "needs_revision" ? "Edit Pengajuan Event" : "Ubah Pengajuan Event"}
              </Link>
            )}
          </div>
          {pendingSubmissions.length > 1 && (
            <button
              type="button"
              onClick={() => setShowAllSubmissions((current) => !current)}
              className="mt-4 text-xs font-bold text-[#29374A] underline"
            >
              {showAllSubmissions ? "Sembunyikan Pengajuan Lain" : `Tampilkan Semua Pengajuan (${pendingSubmissions.length})`}
            </button>
          )}
          {showAllSubmissions && pendingSubmissions.slice(1).map((submission) => {
            const status = submission.status || "pending_review";
            return (
              <div key={submission.id} className="mt-4 border-t border-[#E4DCCF] pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-[#29374A]">{submission.title}</h3>
                  <span className={`mt-1 inline-block px-2 py-1 rounded-full text-[11px] font-bold ${submissionStatusColors[status] || "bg-[#F0E9DC] text-[#29374A]"}`}>
                    {submissionStatusLabels[status] || status}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {status === "rejected" ? (
                    <Link href={`/event/${encodeURIComponent(submission.id)}`} className="px-3 py-2 bg-[#315E9E] text-white text-xs font-bold rounded-md">Lihat Detail</Link>
                  ) : (
                    <Link href={`/pengajuan-event?edit=${encodeURIComponent(submission.id)}`} className="px-3 py-2 bg-[#315E9E] text-white text-xs font-bold rounded-md">Edit Pengajuan</Link>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* Status Event & Informasi yang Sudah Diterima Admin */}
      {approvedSubmissions.length > 0 && (
        <section className="bg-[#FFFCF6] border border-[#E4DCCF] rounded-xl p-6 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#92959C]">Disetujui Admin</span>
              <h2 className="mt-0.5 text-base font-bold text-[#29374A]">
                Status Event &amp; Informasi Anda ({approvedSubmissions.length})
              </h2>
            </div>
            <Link
              href="/pengajuan-event"
              className="inline-flex w-fit px-3.5 py-2 bg-[#315E9E] text-white text-xs font-bold rounded-md hover:bg-[#244777] transition"
            >
              + Ajukan Baru
            </Link>
          </div>
          {submissionFeedback && (
            <div
              role="status"
              className="mb-4 p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg text-xs font-semibold flex items-center justify-between"
            >
              <span>✓ {submissionFeedback}</span>
              <button
                type="button"
                onClick={() => setSubmissionFeedback(null)}
                className="text-emerald-700 hover:text-emerald-900 cursor-pointer ml-2"
                aria-label="Tutup notifikasi"
              >
                ✕
              </button>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-[#E4DCCF] text-[11px] uppercase tracking-wider text-[#6F7580] bg-[#F7F4EE]">
                  <th className="py-3 px-3 font-bold">Judul &amp; Kategori</th>
                  <th className="py-3 px-3 font-bold">Tipe</th>
                  <th className="py-3 px-3 font-bold">Status</th>
                  <th className="py-3 px-3 font-bold">Jadwal</th>
                  <th className="py-3 px-3 font-bold">Pendaftar</th>
                  <th className="py-3 px-3 font-bold">Batas Tayang</th>
                  <th className="py-3 px-3 font-bold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4DCCF]">
                {approvedSubmissions.map((item) => {
                  const status = item.status || "active";
                  const isInfo = item.eventType === "information";
                  const isExtended = Boolean(item.listingExpiresAt);
                  const canEditItem = (status === "active" || status === "published") && !item.archivedAt && !isExtended;
                  const listingState = {
                    eventType: item.eventType,
                    status,
                    eventEndsAt: item.eventEndsAt ? new Date(item.eventEndsAt) : null,
                    listingExpiresAt: item.listingExpiresAt ? new Date(item.listingExpiresAt) : null,
                    archiveExpiresAt: item.archiveExpiresAt ? new Date(item.archiveExpiresAt) : null,
                    archivedAt: item.archivedAt ? new Date(item.archivedAt) : null,
                  };
                  const listingUntil = effectiveListingExpiresAt(listingState);
                  const archiveAt = effectiveArchiveExpiresAt(listingState);
                  const extensionCheck = nowMs !== null ? getExtensionEligibility(listingState, new Date(nowMs)) : null;
                  const needsExtension = extensionCheck
                    ? extensionCheck.eligible
                    : (!isInfo && status === "completed" && !item.archivedAt);
                  const isListingExpired =
                    nowMs !== null && !!listingUntil && listingUntil.getTime() <= nowMs && !item.archivedAt;

                  return (
                    <tr key={item.id} className="hover:bg-[#F7F4EE]/60 transition-colors">
                      <td className="py-3 px-3 align-top">
                        <Link
                          href={`/event/${encodeURIComponent(item.id)}`}
                          className="font-bold text-[#29374A] hover:text-[#315E9E] hover:underline block"
                        >
                          {item.title}
                        </Link>
                        <span className="text-[11px] text-[#6F7580]">
                          {item.category} · {item.location}
                        </span>
                      </td>
                      <td className="py-3 px-3 align-top whitespace-nowrap">
                        <span className="inline-block px-2 py-0.5 rounded bg-[#F0E9DC] text-[#29374A] text-[11px] font-semibold">
                          {isInfo ? "Informasi" : "Event"}
                        </span>
                      </td>
                      <td className="py-3 px-3 align-top whitespace-nowrap">
                        <span className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold ${submissionStatusColors[status] || "bg-[#F0E9DC] text-[#29374A]"}`}>
                          {submissionStatusLabels[status] || status}
                        </span>
                        {isExtended && (
                          <span className="mt-1 block w-fit px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                            Diperpanjang
                          </span>
                        )}
                        {item.archivedAt && (
                          <span className="mt-1 block text-[11px] font-semibold text-[#6F7580]">
                            Diarsipkan
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 align-top whitespace-nowrap text-xs text-[#29374A]">
                        <span>{item.date}</span>
                        {item.time && <span className="block text-[11px] text-[#6F7580]">{item.time}</span>}
                      </td>
                      <td className="py-3 px-3 align-top whitespace-nowrap text-xs text-[#29374A]">
                        {isInfo ? (
                          <span className="text-[#6F7580]">-</span>
                        ) : (
                          <span>
                            {item.registeredCount ?? 0} / {item.quota ?? "-"}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 align-top text-xs">
                        {item.archivedAt ? (
                          <span className="text-[#6F7580]">Sudah diarsipkan</span>
                        ) : listingUntil ? (
                          <div>
                            <span className={isListingExpired ? "font-semibold text-amber-800" : "text-[#29374A]"}>
                              {listingUntil.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}
                            </span>
                            {needsExtension && (
                              <span className="block text-[11px] font-semibold text-amber-700">
                                {isListingExpired ? "Perlu diperpanjang" : "Dapat diperpanjang"}
                                {archiveAt ? ` · Arsip ${archiveAt.toLocaleDateString("id-ID", { day: "numeric", month: "short" })}` : ""}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-[#6F7580]">
                            {status === "active" || status === "published" ? "Aktif tayang" : "-"}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {canEditItem ? (
                            <Link
                              href={`/pengajuan-event?edit=${encodeURIComponent(item.id)}`}
                              title="Edit"
                              aria-label={`Edit ${item.title}`}
                              className="inline-flex items-center justify-center p-1.5 rounded-lg border border-[#E4DCCF] bg-[#FFFCF6] text-[#29374A] hover:bg-[#F0E9DC] transition"
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  strokeWidth={2}
                                  d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                                />
                              </svg>
                            </Link>
                          ) : (
                            <button
                              type="button"
                              disabled
                              title={
                                isExtended
                                  ? "Event/informasi dalam status Diperpanjang tidak dapat diedit"
                                  : "Event yang sudah selesai atau diarsipkan tidak dapat diedit"
                              }
                              aria-label={`Edit ${item.title} tidak tersedia`}
                              className="inline-flex items-center justify-center p-1.5 rounded-lg border border-[#E4DCCF] bg-[#F7F4EE] text-[#92959C] opacity-50 cursor-not-allowed"
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  strokeWidth={2}
                                  d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                                />
                              </svg>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              setDeleteEventError(null);
                              setDeleteEventStep(1);
                              setDeleteEventTarget(item);
                            }}
                            title="Hapus"
                            aria-label={`Hapus ${item.title}`}
                            className="inline-flex items-center justify-center p-1.5 rounded-lg border border-red-200 bg-red-50/80 text-red-600 hover:bg-red-100 hover:text-red-700 transition cursor-pointer"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                              />
                            </svg>
                          </button>

                          {(status === "active" || status === "published") && !item.archivedAt && (
                            <Link
                              href={`/promosi/${encodeURIComponent(item.id)}`}
                              className={
                                item.promotion
                                  ? "px-2.5 py-1.5 bg-emerald-600 text-white text-[11px] font-bold rounded-md hover:bg-emerald-700 transition"
                                  : "px-2.5 py-1.5 border border-[#315E9E] text-[#315E9E] text-[11px] font-bold rounded-md hover:bg-[#EEF3FA] transition"
                              }
                            >
                              {item.promotion ? "Promoted" : "Promosi"}
                            </Link>
                          )}
                          {needsExtension && (
                            <Link
                              href={`/perpanjang/${encodeURIComponent(item.id)}`}
                              className="px-2.5 py-1.5 bg-amber-600 text-white text-[11px] font-bold rounded-md hover:bg-amber-700 transition"
                            >
                              Perpanjang
                            </Link>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <div className="flex flex-col lg:flex-row items-start gap-8">
        {/* Left Column: Interactive Tabs Container */}
        <div className="flex-1 w-full bg-[#FFFCF6] border border-[#E4DCCF] rounded-xl shadow-xs overflow-hidden">
          {/* Tab Headers */}
          <div className="flex border-b border-[#E4DCCF] text-xs sm:text-sm font-bold bg-[#F7F4EE]/50">
            <button
              type="button"
              onClick={() => setActiveTab("registered")}
              className={`flex-1 py-3.5 px-4 text-center border-b-2 transition cursor-pointer ${
                activeTab === "registered"
                  ? "border-[#244777] text-[#29374A] bg-[#FFFCF6]"
                  : "border-transparent text-[#6F7580] hover:text-[#29374A]"
              }`}
            >
              Event yang Diikuti ({registeredEvents.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("saved")}
              className={`flex-1 py-3.5 px-4 text-center border-b-2 transition cursor-pointer ${
                activeTab === "saved"
                  ? "border-[#244777] text-[#29374A] bg-[#FFFCF6]"
                  : "border-transparent text-[#6F7580] hover:text-[#29374A]"
              }`}
            >
              Disimpan ({savedEvents.length})
            </button>
          </div>

          {/* Tab 1: Event Diikuti (E-Tickets) */}
          {activeTab === "registered" && (
            <div className="p-6 flex flex-col gap-4">
              {registeredEvents.length === 0 ? (
                <div className="p-8 text-center border border-dashed border-[#E4DCCF] rounded-lg bg-[#F7F4EE]/40 flex flex-col items-center gap-3">
                  <p className="text-sm font-semibold text-[#29374A]">Belum ada event yang diikuti</p>
                  <p className="text-xs text-[#6F7580] max-w-sm">
                    Anda belum mendaftar ke event mana pun. Jelajahi berbagai event menarik dan daftar sekarang.
                  </p>
                  <Link
                    href="/event"
                    className="px-4 py-2 bg-[#315E9E] text-white font-semibold text-xs rounded-md hover:bg-[#244777] transition"
                  >
                    Jelajahi Event &rarr;
                  </Link>
                </div>
              ) : (
                registeredEvents.map((ticket) => (
                (() => {
                  const eventStatus = registeredEventStatuses[ticket.eventId];
                  const isCancelled = eventStatus === "cancelled";
                  const isCompleted = eventStatus === "completed";
                  const isClosed = isCancelled || isCompleted;
                  return (
                <div
                  key={ticket.ticketId}
                  className="p-4 sm:p-5 border border-[#E4DCCF] rounded-lg flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-[#F7F4EE]/40 hover:border-[#B9B2A7] transition"
                >
                  <div className="flex flex-col gap-1.5 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#E4DCCF] text-[#29374A]">
                        {ticket.category}
                      </span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                        isCancelled
                          ? "bg-rose-100 text-rose-800"
                          : isCompleted
                            ? "bg-[#EAE2D4] text-[#29374A]"
                            : "bg-emerald-100 text-emerald-800"
                      }`}>
                        {isCancelled
                          ? "Event Dibatalkan"
                          : isCompleted
                            ? "Event Selesai"
                            : "Anda sudah terdaftar"}
                      </span>
                    </div>

                    <h3 className="text-base font-bold text-[#29374A] leading-snug">
                      {ticket.eventTitle}
                    </h3>

                    <div className="flex flex-wrap items-center gap-y-1 gap-x-4 text-xs text-[#6F7580] mt-1">
                      <span className="flex items-center gap-1"><svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M8 3v4m8-4v4M4 10h16" /></svg>{ticket.date}</span>
                      <span className="flex items-center gap-1"><svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 2.5" /></svg>{ticket.time}</span>
                      <span className="flex items-center gap-1"><svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" /><circle cx="12" cy="10" r="2" /></svg>{ticket.location}</span>
                    </div>
                  </div>

                  <div className="flex sm:flex-col gap-2 w-full sm:w-auto shrink-0">
                    {!isClosed && (
                      <button
                        type="button"
                        onClick={() => setSelectedTicket(ticket)}
                        className="flex-1 sm:flex-none px-4 py-2 bg-[#315E9E] text-white font-bold text-xs rounded-md hover:bg-[#244777] transition cursor-pointer text-center"
                      >
                        Lihat E-Ticket QR
                      </button>
                    )}
                    <Link
                      href={`/event/${ticket.eventId}`}
                      className="flex-1 sm:flex-none px-4 py-2 border border-[#E4DCCF] bg-[#FFFCF6] text-[#29374A] font-semibold text-xs rounded-md hover:bg-[#F7F4EE] transition text-center"
                    >
                      Detail Event
                    </Link>
                  </div>
                </div>
                  );
                })()
              ))
              )}
            </div>
          )}

          {/* Tab 2: Event Disimpan (Wishlist) */}
          {activeTab === "saved" && (
            <div className="p-6 flex flex-col gap-4">
              {wishlistError && (
                <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs font-semibold text-red-700">
                  {wishlistError}
                </div>
              )}
              {savedEvents.length === 0 ? (
                <div className="p-8 text-center border border-dashed border-[#E4DCCF] rounded-lg bg-[#F7F4EE]/40 flex flex-col items-center gap-3">
                  <p className="text-sm font-semibold text-[#29374A]">Belum ada event yang disimpan</p>
                  <p className="text-xs text-[#6F7580] max-w-sm">
                    Simpan event yang menarik perhatian Anda agar mudah ditemukan dan diingatkan kembali nanti.
                  </p>
                  <Link
                    href="/event"
                    className="px-4 py-2 bg-[#315E9E] text-white font-semibold text-xs rounded-md hover:bg-[#244777] transition"
                  >
                    Jelajahi Event &rarr;
                  </Link>
                </div>
              ) : (
                savedEvents.map((evt) => {
                const lifecycle = getEventLifecycleStatus(evt);

                return (
                <div
                  key={evt.id}
                  className="p-4 border border-[#E4DCCF] rounded-lg flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-[#FFFCF6] hover:border-[#B9B2A7] transition"
                >
                  <div className="flex flex-col gap-1 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#F0E9DC] text-[#29374A] border border-[#E4DCCF]">
                        {evt.category}
                      </span>
                      {evt.eventType === "information" ? (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-700">
                          Informasi
                        </span>
                      ) : (
                        <span className="text-xs font-bold text-emerald-700">
                          {evt.price === 0 ? "Gratis" : `Rp ${evt.price.toLocaleString("id-ID")}`}
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm sm:text-base font-bold text-[#29374A]">
                      {evt.title}
                    </h3>
                    <p className="text-xs text-[#6F7580]">
                      <span className="inline-flex items-center gap-1"><svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M8 3v4m8-4v4M4 10h16" /></svg>{evt.date}</span> &bull; <span className="inline-flex items-center gap-1"><svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" /><circle cx="12" cy="10" r="2" /></svg>{evt.location}</span>
                    </p>
                    <span className={`mt-1 w-fit px-2 py-0.5 rounded-full text-[10px] font-bold border ${lifecycle.badgeClass}`}>
                      {lifecycle.label}
                    </span>
                  </div>

                  <div className="flex w-full sm:w-auto flex-wrap justify-end gap-2 shrink-0">
                    <Link
                      href={`/event/${evt.id}`}
                      className="px-4 py-2 bg-[#315E9E] text-white font-semibold text-xs rounded-md hover:bg-[#244777] transition text-center"
                    >
                      Lihat Detail &rarr;
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        setWishlistError(null);
                        if (authUser?.id) toggleWishlist(authUser.id, evt.id);
                      }}
                      className="px-3 py-2 border border-[#E4DCCF] text-[#29374A] font-semibold text-xs rounded-md hover:bg-[#F7F4EE] transition"
                    >
                      Hapus
                    </button>
                  </div>
                </div>
                );
              })
              )}
            </div>
          )}
        </div>

        {/* Right Column: Pengaturan Notifikasi & Navigasi */}
        <aside className="w-full lg:w-80 flex flex-col gap-5 shrink-0">
          {/* Card Pengaturan Notifikasi (Sesuai behaviour.txt) */}
          <div className="bg-[#FFFCF6] border border-[#E4DCCF] rounded-xl p-5 shadow-xs flex flex-col gap-4">
            <div>
              <h3 className="text-sm font-bold text-[#29374A]">Pengaturan Notifikasi</h3>
            </div>

            <div className="flex flex-col gap-3 pt-1">
              {prefError && (
                <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-red-600 bg-red-50 border border-red-200 rounded-md px-2.5 py-1.5">
                  <span>{prefError}</span>
                  <button
                    type="button"
                    onClick={() => void loadNotificationPrefs()}
                    disabled={isLoadingPrefs}
                    className="font-bold underline hover:text-red-800 cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    {isLoadingPrefs ? "Memuat..." : "Coba lagi"}
                  </button>
                </div>
              )}
              {/* Reminder Event */}
              <div className="flex items-start justify-between gap-3 p-3 rounded-lg border border-[#E4DCCF] bg-[#F7F4EE]/50">
                <div className="flex flex-col">
                  <span className="text-xs font-bold text-[#29374A]">Reminder event</span>
                  <span className="text-[10px] text-[#6F7580] leading-snug mt-0.5">
                    Pengingat event yang sudah disimpan atau didaftarkan.
                  </span>
                </div>
                <button
                  type="button"
                  disabled={!isPrefsLoaded || isLoadingPrefs || Boolean(savingPrefs.reminderEvent)}
                  onClick={() => handleTogglePref("reminderEvent")}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition cursor-pointer shrink-0 disabled:opacity-60 ${isLoadingPrefs || savingPrefs.reminderEvent ? "disabled:cursor-wait" : "disabled:cursor-not-allowed"} ${
                    notificationPrefs.reminderEvent
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-gray-200 text-gray-600"
                  }`}
                >
                  {notificationPrefs.reminderEvent ? "Aktif" : "Nonaktif"}
                </button>
              </div>

              {/* Update Event */}
              <div className="flex items-start justify-between gap-3 p-3 rounded-lg border border-[#E4DCCF] bg-[#F7F4EE]/50">
                <div className="flex flex-col">
                  <span className="text-xs font-bold text-[#29374A]">Update event</span>
                  <span className="text-[10px] text-[#6F7580] leading-snug mt-0.5">
                    Informasi perubahan tanggal, waktu, atau lokasi.
                  </span>
                </div>
                <button
                  type="button"
                  disabled={!isPrefsLoaded || isLoadingPrefs || Boolean(savingPrefs.updateEvent)}
                  onClick={() => handleTogglePref("updateEvent")}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition cursor-pointer shrink-0 disabled:opacity-60 ${isLoadingPrefs || savingPrefs.updateEvent ? "disabled:cursor-wait" : "disabled:cursor-not-allowed"} ${
                    notificationPrefs.updateEvent
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-gray-200 text-gray-600"
                  }`}
                >
                  {notificationPrefs.updateEvent ? "Aktif" : "Nonaktif"}
                </button>
              </div>

              {/* Informasi Umum */}
              <div className="flex items-start justify-between gap-3 p-3 rounded-lg border border-[#E4DCCF] bg-[#F7F4EE]/50">
                <div className="flex flex-col">
                  <span className="text-xs font-bold text-[#29374A]">Informasi umum</span>
                  <span className="text-[10px] text-[#6F7580] leading-snug mt-0.5">
                    Pengumuman dan informasi dari platform.
                  </span>
                </div>
                <button
                  type="button"
                  disabled={!isPrefsLoaded || isLoadingPrefs || Boolean(savingPrefs.generalInfo)}
                  onClick={() => handleTogglePref("generalInfo")}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition cursor-pointer shrink-0 disabled:opacity-60 ${isLoadingPrefs || savingPrefs.generalInfo ? "disabled:cursor-wait" : "disabled:cursor-not-allowed"} ${
                    notificationPrefs.generalInfo
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-gray-200 text-gray-600"
                  }`}
                >
                  {notificationPrefs.generalInfo ? "Aktif" : "Nonaktif"}
                </button>
              </div>
            </div>
          </div>

          <div className="bg-[#FFFCF6] border border-[#E4DCCF] rounded-xl p-5 shadow-xs">
            <Link
              href="/event"
              className="w-full py-2.5 bg-[#315E9E] text-white text-xs font-bold rounded-md hover:bg-[#244777] transition block text-center"
            >
              Cari Event Lainnya &rarr;
            </Link>
          </div>
        </aside>
      </div>

      {/* Modal E-Ticket QR Code */}
      {selectedTicket && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="bg-[#FFFCF6] border border-[#E4DCCF] rounded-xl max-w-sm w-full p-6 shadow-2xl flex flex-col items-center gap-5 text-center animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between w-full border-b border-[#E4DCCF] pb-3">
              <span className="text-xs font-bold text-[#92959C] uppercase">E-TICKET RESMI</span>
              <button
                type="button"
                onClick={() => setSelectedTicket(null)}
                className="text-[#92959C] hover:text-[#6F7580] cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="flex flex-col gap-1">
              <h3 className="text-base font-bold text-[#29374A]">
                {selectedTicket.eventTitle}
              </h3>
              <span className="text-xs text-[#6F7580]">
                {selectedTicket.date} &bull; {selectedTicket.time}
              </span>
            </div>

            {/* Mock QR Image */}
            <div className="p-3 bg-[#FFFCF6] border border-[#E4DCCF] rounded-xl shadow-xs">
              <div className="relative w-44 h-44">
                <Image
                  src={selectedTicket.qrCodeMock || "https://api.qrserver.com/v1/create-qr-code/?size=176x176&data=EVENTHUB-TIKET"}
                  alt={`QR Code ${selectedTicket.ticketId}`}
                  fill
                  className="object-contain"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1 w-full p-3 bg-[#F7F4EE] rounded-lg border border-[#E4DCCF] text-xs">
              <div className="flex justify-between">
                <span className="text-[#6F7580]">Nomor Tiket:</span>
                <span className="font-mono font-bold text-[#29374A]">#{selectedTicket.ticketId}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#6F7580]">Peserta:</span>
                <span className="font-semibold text-[#29374A]">{authUser.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#6F7580]">Lokasi:</span>
                <span className="text-[#29374A] truncate max-w-[170px]">{selectedTicket.location}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                window.print();
              }}
              className="w-full py-2.5 bg-[#315E9E] text-white font-bold text-xs rounded-md hover:bg-[#244777] transition cursor-pointer print:hidden"
            >
              Unduh / Cetak Tiket (PDF)
            </button>
          </div>
        </div>
      )}

      {/* Modal Edit Profil Pengguna */}
      {isEditModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="bg-[#FFFCF6] border border-[#E4DCCF] rounded-xl max-w-lg w-full p-6 sm:p-7 shadow-2xl flex flex-col gap-5 animate-in fade-in zoom-in-95 duration-150 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#E4DCCF] pb-3">
              <div className="flex items-center gap-2">
                <svg className="w-5 h-5 text-[#315E9E]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                </svg>
                <h2 className="text-base font-bold text-[#29374A]">Edit Profil Pengguna</h2>
              </div>
              <button
                type="button"
                onClick={closeEditModal}
                disabled={isSavingProfile}
                className="text-[#92959C] hover:text-[#29374A] cursor-pointer text-sm font-bold p-1 disabled:opacity-50 disabled:cursor-not-allowed"
                aria-label="Tutup modal edit profil"
              >
                ✕
              </button>
            </div>

            {profileError && (
              <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-md">
                {profileError}
              </div>
            )}

            {profileSuccess && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-md">
                {profileSuccess}
              </div>
            )}

            <form onSubmit={handleSaveProfile} className="flex flex-col gap-4 text-xs">
              {/* Foto Profil */}
              <div className="flex flex-col gap-2 p-3.5 bg-[#F7F4EE] border border-[#E4DCCF] rounded-lg">
                <span className="font-bold text-[#29374A] uppercase tracking-wide text-[11px]">
                  Foto Profil
                </span>
                <div className="flex items-center gap-4">
                  <div className="w-16 h-16 rounded-full overflow-hidden border-2 border-[#E4DCCF] bg-[#315E9E] text-white font-bold text-xl flex items-center justify-center shrink-0 relative shadow-xs">
                    {editAvatarPreview ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={editAvatarPreview}
                        alt="Preview Foto Profil"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span>{(editName || authUser.name).slice(0, 2).toUpperCase()}</span>
                    )}
                  </div>
                  <div className="flex-1 flex flex-col gap-2">
                    <label className="cursor-pointer inline-flex items-center justify-center px-3 py-1.5 bg-[#FFFCF6] border border-[#E4DCCF] hover:bg-[#F0E9DC] text-[#29374A] font-semibold text-xs rounded-md transition w-fit shadow-xs">
                      <span>Unggah Foto Baru</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        className="hidden"
                        onChange={handleAvatarFileChange}
                      />
                    </label>
                    <span className="text-[10px] text-[#6F7580]">
                      Format JPG, PNG, WEBP, atau GIF (Maks. 5 MB).
                    </span>
                    {editAvatarPreview && (
                      <button
                        type="button"
                        onClick={handleRemoveAvatar}
                        className="text-[11px] text-red-600 hover:text-red-800 font-semibold w-fit text-left cursor-pointer"
                      >
                        Hapus Foto Profil
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Nama Lengkap */}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="edit-name" className="font-bold text-[#29374A]">
                  Nama Lengkap <span className="text-red-500">*</span>
                </label>
                <input
                  id="edit-name"
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="Masukkan nama lengkap"
                  className="px-3.5 py-2.5 bg-[#FFFCF6] border border-[#E4DCCF] rounded-md text-[#29374A] focus:outline-none focus:border-[#315E9E] transition"
                />
              </div>

              {/* Email */}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="edit-email" className="font-bold text-[#29374A]">
                  Email Akun <span className="text-red-500">*</span>
                </label>
                <input
                  id="edit-email"
                  type="email"
                  required
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  placeholder="nama@email.com"
                  className="px-3.5 py-2.5 bg-[#FFFCF6] border border-[#E4DCCF] rounded-md text-[#29374A] focus:outline-none focus:border-[#315E9E] transition"
                />
              </div>

              {/* Universitas / Instansi */}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="edit-univ" className="font-bold text-[#29374A]">
                  Universitas / Instansi {authUser.role === "user" && <span className="text-red-500">*</span>}
                </label>
                <input
                  id="edit-univ"
                  type="text"
                  required={authUser.role === "user"}
                  value={editUniversity}
                  onChange={(e) => setEditUniversity(e.target.value)}
                  placeholder="Contoh: Universitas Indonesia"
                  className="px-3.5 py-2.5 bg-[#FFFCF6] border border-[#E4DCCF] rounded-md text-[#29374A] focus:outline-none focus:border-[#315E9E] transition"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E4DCCF]">
                <button
                  type="button"
                  onClick={closeEditModal}
                  disabled={isSavingProfile}
                  className="px-4 py-2 bg-[#FFFCF6] border border-[#E4DCCF] text-[#6F7580] hover:text-[#29374A] rounded-md font-semibold text-xs transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingProfile || isClosingEditModal}
                  className="px-4 py-2 bg-[#315E9E] hover:bg-[#244777] text-white rounded-md font-bold text-xs transition cursor-pointer flex items-center gap-2 shadow-xs disabled:opacity-50"
                >
                  {isSavingProfile ? (
                    <>
                      <svg className="animate-spin h-3.5 w-3.5 text-white" viewBox="0 0 24 24" fill="none">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                      </svg>
                      Menyimpan...
                    </>
                  ) : (
                    "Simpan Perubahan"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Pop-up Konfirmasi Hapus Event dari Profil (2 langkah jika status Diperpanjang) */}
      <ConfirmDialog
        open={Boolean(deleteEventTarget)}
        onClose={() => {
          setDeleteEventTarget(null);
          setDeleteEventStep(1);
          setDeleteEventError(null);
        }}
        onConfirm={async () => {
          if (!deleteEventTarget || isDeletingEvent || !authUser) return;
          const isExtended = Boolean(deleteEventTarget.listingExpiresAt);
          if (isExtended && deleteEventStep === 1) {
            setDeleteEventStep(2);
            return;
          }
          setIsDeletingEvent(true);
          setDeleteEventError(null);
          try {
            await apiDeleteEvent(deleteEventTarget.id);
            const nextSubmissions = submittedEvents.filter((e) => e.id !== deleteEventTarget.id);
            setSubmittedEvents(nextSubmissions);
            saveSubmittedEvents(authUser.id, nextSubmissions);
            setSubmissionFeedback(`"${deleteEventTarget.title}" berhasil dihapus.`);
            setDeleteEventTarget(null);
            setDeleteEventStep(1);
          } catch (err) {
            setDeleteEventError(err instanceof Error ? err.message : "Gagal menghapus event.");
          } finally {
            setIsDeletingEvent(false);
          }
        }}
        variant={
          deleteEventTarget?.listingExpiresAt && deleteEventStep === 1
            ? "warning"
            : "danger"
        }
        title={
          deleteEventTarget?.listingExpiresAt
            ? deleteEventStep === 1
              ? "Hapus Event Status Diperpanjang? (1/2)"
              : "Konfirmasi Akhir Penghapusan (2/2)"
            : "Hapus Event / Informasi?"
        }
        description={
          deleteEventTarget?.listingExpiresAt
            ? deleteEventStep === 1
              ? "Event atau informasi ini sedang dalam status Diperpanjang. Menghapusnya akan menghentikan masa tayang aktif yang telah diperpanjang."
              : "Apakah Anda benar-benar yakin ingin menghapus permanen event/informasi berstatus Diperpanjang ini?"
            : "Item yang dihapus akan hilang dari daftar publik EventHub serta riwayat pengajuan Anda."
        }
        subject={
          deleteEventTarget
            ? {
                label: `${deleteEventTarget.category} · ${deleteEventTarget.date}${
                  deleteEventTarget.listingExpiresAt ? " · Status: Diperpanjang" : ""
                }`,
                title: deleteEventTarget.title,
                subtitle: deleteEventTarget.location,
              }
            : undefined
        }
        warningText={
          deleteEventTarget?.listingExpiresAt && deleteEventStep === 1
            ? "Diperlukan dua kali konfirmasi untuk menghapus event/informasi yang sedang dalam status Diperpanjang."
            : "Tindakan ini bersifat permanen dan tidak dapat dibatalkan."
        }
        errorMessage={deleteEventError}
        confirmLabel={
          deleteEventTarget?.listingExpiresAt && deleteEventStep === 1
            ? "Lanjutkan Konfirmasi"
            : "Ya, Hapus Permanen"
        }
        cancelLabel="Batal"
        isLoading={isDeletingEvent}
        loadingLabel="Menghapus..."
      />
    </div>
  );
}
