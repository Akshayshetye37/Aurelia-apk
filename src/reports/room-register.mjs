function text(value, max = 240) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
}

function amount(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
}

function isRateVerified(booking) {
  return booking?.legacyRateReviewRequired !== true &&
    booking?.roomRate != null &&
    Number.isFinite(Number(booking.roomRate)) &&
    Number(booking.roomRate) > 0;
}

function overlapsRange(booking, fromDay, toDay) {
  const checkIn = Number(booking?.in);
  const checkOut = Number(booking?.out);
  return Number.isFinite(checkIn) && Number.isFinite(checkOut) &&
    checkIn <= toDay && checkOut > fromDay;
}

export function buildRoomRegisterReport({
  bookings = [],
  rooms = [],
  guests = [],
  fromDay,
  toDay,
  roomId = "all",
  property = {},
  generatedAt = new Date().toISOString()
} = {}) {
  if (!Number.isInteger(fromDay) || !Number.isInteger(toDay) || fromDay > toDay) {
    throw new TypeError("A valid inclusive report date range is required.");
  }
  if (!Array.isArray(bookings) || !Array.isArray(rooms) || !Array.isArray(guests)) {
    throw new TypeError("Room register source data is invalid.");
  }

  const guestByName = new Map(guests.map(guest => [text(guest?.n, 100).toLowerCase(), guest]));
  const selectedRooms = rooms.filter(room => roomId === "all" || String(room?.n) === String(roomId));
  const reportRooms = selectedRooms.map(room => {
    const roomBookings = bookings
      .filter(booking => String(booking?.room) === String(room?.n) && overlapsRange(booking, fromDay, toDay))
      .slice()
      .sort((a, b) => Number(a.in) - Number(b.in) || Number(a.id) - Number(b.id));

    const stays = roomBookings.map(booking => {
      const guest = guestByName.get(text(booking?.g, 100).toLowerCase()) || {};
      const hasBookedSnapshot = isRateVerified(booking);
      const configuredRoomRate = Number(room?.r);
      const canRecoverFromRoom = !hasBookedSnapshot &&
        (booking?.roomRate == null || !Number.isFinite(Number(booking.roomRate)) || Number(booking.roomRate) <= 0) &&
        Number.isFinite(configuredRoomRate) && configuredRoomRate > 0 && configuredRoomRate <= 1000000;
      const rateVerified = hasBookedSnapshot || canRecoverFromRoom;
      const rateSource = hasBookedSnapshot ? "BOOKING_RATE_SNAPSHOT" :
        canRecoverFromRoom ? "ROOM_RATE_CONFIGURATION_FALLBACK" : "UNVERIFIED";
      const nights = Math.max(1, Number(booking.out) - Number(booking.in));
      const nightlyRate = hasBookedSnapshot ? amount(booking.roomRate) :
        canRecoverFromRoom ? amount(configuredRoomRate) : null;
      const roomSubtotal = rateVerified ? amount(nights * nightlyRate) : null;
      const charges = (Array.isArray(booking.ch) ? booking.ch : []).map(item => ({
        label: text(item?.l || "Additional charge", 100),
        amount: amount(item?.a)
      }));
      const discount = amount(booking.dc);
      const payments = (Array.isArray(booking.pays) ? booking.pays : []).map(payment => ({
        method: text(payment?.m || "Payment", 80),
        reference: text(payment?.r || "", 80),
        at: text(payment?.at || "", 40),
        amount: amount(payment?.a),
        reversed: !!payment?.reversedAt
      }));
      const paid = payments.reduce((sum, payment) => sum + (payment.reversed ? 0 : payment.amount), 0);
      const chargesTotal = charges.reduce((sum, item) => sum + item.amount, 0);
      const total = rateVerified ? Math.max(0, roomSubtotal + chargesTotal - discount) : null;
      return {
        bookingId: text(booking?.id, 80),
        guestName: text(booking?.g || "Guest not recorded", 100),
        guestPhone: text(guest?.ph || booking?.ph || booking?.phone || "", 32),
        guestEmail: text(guest?.em || "", 120),
        occupants: (Array.isArray(booking?.oc) ? booking.oc : Array.isArray(guest?.occ) ? guest.occ : [])
          .map(item => ({ name: text(item?.n, 100), relation: text(item?.rel, 60) }))
          .filter(item => item.name),
        status: text(booking?.st || "unknown", 24),
        checkInDay: Number(booking.in),
        checkOutDay: Number(booking.out),
        checkInAt: text(booking?.actualCheckInAt || "", 40),
        checkOutAt: text(booking?.actualCheckOutAt || "", 40),
        nights,
        rateVerified,
        rateSource,
        nightlyRate,
        roomSubtotal,
        charges,
        chargesTotal,
        discount,
        payments,
        paid,
        total,
        balance: total == null ? null : Math.max(0, amount(total - paid)),
        rateVerifiedAt: text(booking?.legacyRateVerifiedAt || "", 40),
        rateVerifiedBy: text(booking?.legacyRateVerifiedBy || (canRecoverFromRoom ? "ROOM_RATE_CONFIGURATION" : ""), 80),
        rateSourceNote: text(booking?.legacyRateSourceNote || (canRecoverFromRoom ? "Recovered from configured room tariff" : ""), 240),
        invoice: text(booking?.iv || "", 80),
        extensions: (Array.isArray(booking?.extensionHistory) ? booking.extensionHistory : []).map(item => ({
          from: text(item?.from, 20), to: text(item?.to, 20),
          nights: Number(item?.nights) || 0, added: amount(item?.added)
        }))
      };
    });

    return {
      roomNumber: text(room?.n, 32),
      roomType: text(room?.t || "Room", 80),
      currentStatus: text(room?.s || "unknown", 24),
      stays
    };
  }).sort((a, b) => a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true }));

  const allStays = reportRooms.flatMap(room => room.stays);
  const verifiedStays = allStays.filter(stay => stay.rateVerified);
  return {
    property: {
      name: text(property?.name || "Property", 120),
      address: text(property?.address || "", 240),
      phone: text(property?.phone || "", 40),
      email: text(property?.email || "", 120),
      taxId: text(property?.taxId || "", 40),
      logoDataUrl: typeof property?.logoDataUrl === "string" &&
        property.logoDataUrl.length <= 420000 &&
        /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(property.logoDataUrl)
        ? property.logoDataUrl : ""
    },
    fromDay,
    toDay,
    generatedAt: text(generatedAt, 40),
    roomCount: reportRooms.length,
    stayCount: allStays.length,
    unverifiedRateCount: allStays.filter(stay => !stay.rateVerified).length,
    verifiedRoomRevenue: amount(verifiedStays.reduce((sum, stay) => sum + stay.total, 0)),
    recordedPaymentsReceived: amount(allStays.reduce((sum, stay) => sum + stay.paid, 0)),
    verifiedBalanceDue: amount(verifiedStays.reduce((sum, stay) => sum + stay.balance, 0)),
    rooms: reportRooms
  };
}
