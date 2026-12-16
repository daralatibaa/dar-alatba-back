import mongoose from "mongoose";
import { requireCustomer } from "./accounts";
import { parseBoolean, requiredText, textValue } from "./body";
import { ApiError } from "./http";
import { Category, Coupon, CouponRedemption, Product } from "./models";

function assertObjectId(value, label) {
  const id = textValue(value);
  if (!id) return null;
  if (!mongoose.Types.ObjectId.isValid(id)) throw new ApiError(`${label} غير صالح`);
  return id;
}

function normalizeCode(value) {
  return textValue(value).toUpperCase().replace(/\s+/g, "");
}

function parseOptionalDate(value, label) {
  const raw = textValue(value);
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) throw new ApiError(`${label} غير صالح`);
  return date;
}

function parseOptionalMaxUses(value) {
  const raw = textValue(value);
  if (!raw) return null;
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1) throw new ApiError("الحد الأقصى للاستخدامات غير صالح");
  return num;
}

function serializeCoupon(coupon) {
  const item = coupon.toObject ? coupon.toObject() : coupon;
  return {
    ...item,
    _id: String(item._id),
    category: item.category ? String(item.category) : null,
    product: item.product ? String(item.product) : null,
    startsAt: item.startsAt || null,
    endsAt: item.endsAt || null,
    maxUses: item.maxUses == null ? null : item.maxUses,
  };
}

function couponPayload(fields, { partial = false } = {}) {
  const name = partial && fields.name === undefined ? undefined : requiredText(fields.name, "اسم الكوبون", 120);
  const code = partial && fields.code === undefined
    ? undefined
    : normalizeCode(requiredText(fields.code, "كود الكوبون", 40));
  if (code !== undefined && !/^[A-Z0-9_-]{3,40}$/.test(code)) {
    throw new ApiError("كود الكوبون يجب أن يكون حروف/أرقام إنجليزية بدون مسافات");
  }

  let discountType = textValue(fields.discountType).toLowerCase();
  if (!partial || fields.discountType !== undefined) {
    if (discountType !== "percent" && discountType !== "fixed") {
      throw new ApiError("نوع الخصم يجب أن يكون نسبة أو مبلغ ثابت");
    }
  } else {
    discountType = undefined;
  }

  let discountValue;
  if (!partial || fields.discountValue !== undefined) {
    discountValue = Number(fields.discountValue);
    if (!Number.isFinite(discountValue) || discountValue <= 0) {
      throw new ApiError("قيمة الخصم غير صالحة");
    }
    if (discountType === "percent" && discountValue > 100) {
      throw new ApiError("نسبة الخصم لا تتجاوز 100%");
    }
  }

  let appliesTo = textValue(fields.appliesTo).toLowerCase();
  if (!partial || fields.appliesTo !== undefined) {
    if (!appliesTo) appliesTo = "all";
    if (!["all", "category", "product"].includes(appliesTo)) {
      throw new ApiError("نطاق الكوبون غير صالح");
    }
  } else {
    appliesTo = undefined;
  }

  const category = fields.category === undefined && partial
    ? undefined
    : assertObjectId(fields.category, "القسم");
  const product = fields.product === undefined && partial
    ? undefined
    : assertObjectId(fields.product, "المنتج");

  if (appliesTo === "category" && !category) throw new ApiError("يجب اختيار القسم");
  if (appliesTo === "product" && !product) throw new ApiError("يجب اختيار المنتج");

  const startsAt = fields.startsAt === undefined && partial
    ? undefined
    : parseOptionalDate(fields.startsAt, "تاريخ البداية");
  const endsAt = fields.endsAt === undefined && partial
    ? undefined
    : parseOptionalDate(fields.endsAt, "تاريخ النهاية");

  if (startsAt && endsAt && endsAt < startsAt) {
    throw new ApiError("تاريخ النهاية يجب أن يكون بعد تاريخ البداية");
  }

  const maxUses = fields.maxUses === undefined && partial
    ? undefined
    : parseOptionalMaxUses(fields.maxUses);

  const payload = {};
  if (name !== undefined) payload.name = name;
  if (code !== undefined) payload.code = code;
  if (discountType !== undefined) payload.discountType = discountType;
  if (discountValue !== undefined) payload.discountValue = discountValue;
  if (appliesTo !== undefined) {
    payload.appliesTo = appliesTo;
    payload.category = appliesTo === "category" ? category : null;
    payload.product = appliesTo === "product" ? product : null;
  } else {
    if (category !== undefined) payload.category = category;
    if (product !== undefined) payload.product = product;
  }
  if (startsAt !== undefined) payload.startsAt = startsAt;
  if (endsAt !== undefined) payload.endsAt = endsAt;
  if (maxUses !== undefined) payload.maxUses = maxUses;
  if (fields.isActive !== undefined) payload.isActive = parseBoolean(fields.isActive, true);
  return payload;
}

export async function listCoupons() {
  const coupons = await Coupon.find({}).sort({ createdAt: -1 }).limit(500).lean();
  return coupons.map(serializeCoupon);
}

export async function addCoupon(fields) {
  const payload = couponPayload(fields);
  if (payload.appliesTo === "category") {
    const exists = await Category.exists({ _id: payload.category });
    if (!exists) throw new ApiError("القسم غير موجود", 404);
  }
  if (payload.appliesTo === "product") {
    const exists = await Product.exists({ _id: payload.product });
    if (!exists) throw new ApiError("المنتج غير موجود", 404);
  }
  try {
    const coupon = await Coupon.create({ ...payload, usedCount: 0 });
    return serializeCoupon(coupon);
  } catch (error) {
    if (error?.code === 11000) throw new ApiError("كود الكوبون مستخدم مسبقاً", 409);
    throw error;
  }
}

export async function updateCoupon(id, fields) {
  const couponId = assertObjectId(id, "الكوبون");
  const coupon = await Coupon.findById(couponId);
  if (!coupon) throw new ApiError("الكوبون غير موجود", 404);

  const payload = couponPayload(fields, { partial: true });
  const nextApplies = payload.appliesTo || coupon.appliesTo;
  const nextCategory = payload.category !== undefined ? payload.category : coupon.category;
  const nextProduct = payload.product !== undefined ? payload.product : coupon.product;

  if (nextApplies === "category") {
    if (!nextCategory) throw new ApiError("يجب اختيار القسم");
    const exists = await Category.exists({ _id: nextCategory });
    if (!exists) throw new ApiError("القسم غير موجود", 404);
  }
  if (nextApplies === "product") {
    if (!nextProduct) throw new ApiError("يجب اختيار المنتج");
    const exists = await Product.exists({ _id: nextProduct });
    if (!exists) throw new ApiError("المنتج غير موجود", 404);
  }

  Object.assign(coupon, payload);
  if (payload.appliesTo === "all") {
    coupon.category = null;
    coupon.product = null;
  }
  try {
    await coupon.save();
  } catch (error) {
    if (error?.code === 11000) throw new ApiError("كود الكوبون مستخدم مسبقاً", 409);
    throw error;
  }
  return serializeCoupon(coupon);
}

export async function deleteCoupon(id) {
  const couponId = assertObjectId(id, "الكوبون");
  const deleted = await Coupon.findByIdAndDelete(couponId);
  if (!deleted) throw new ApiError("الكوبون غير موجود", 404);
  await CouponRedemption.deleteMany({ coupon: couponId });
  return { ok: true };
}

function assertCouponTiming(coupon, now = new Date()) {
  if (!coupon.isActive) throw new ApiError("هذا الكوبون غير مفعّل حالياً");
  if (coupon.startsAt && now < new Date(coupon.startsAt)) {
    throw new ApiError("هذا الكوبون لم يبدأ بعد");
  }
  if (coupon.endsAt && now > new Date(coupon.endsAt)) {
    throw new ApiError("انتهت صلاحية هذا الكوبون");
  }
  if (coupon.maxUses != null && coupon.usedCount >= coupon.maxUses) {
    throw new ApiError("تم استنفاد الحد الأقصى لاستخدام هذا الكوبون");
  }
}

async function loadProductsByIds(ids) {
  const unique = [...new Set(ids.map(String).filter((id) => mongoose.Types.ObjectId.isValid(id)))];
  if (!unique.length) return new Map();
  const products = await Product.find({ _id: { $in: unique } }).select("category price isActive").lean();
  return new Map(products.map((product) => [String(product._id), product]));
}

function lineMatchesCoupon(coupon, product) {
  if (!product || product.isActive === false) return false;
  if (coupon.appliesTo === "all") return true;
  if (coupon.appliesTo === "product") {
    return String(product._id) === String(coupon.product);
  }
  if (coupon.appliesTo === "category") {
    return String(product.category || "") === String(coupon.category || "");
  }
  return false;
}

function computeDiscount(coupon, eligibleSubtotal) {
  if (eligibleSubtotal <= 0) return 0;
  if (coupon.discountType === "percent") {
    return Math.min(eligibleSubtotal, Math.round((eligibleSubtotal * coupon.discountValue) / 100));
  }
  return Math.min(eligibleSubtotal, Math.round(coupon.discountValue));
}

/**
 * Validate coupon for a logged-in customer against cart lines.
 * lines: [{ productId, quantity, price? }] — server uses DB price when available.
 */
export async function quoteCoupon({ token, code, lines }) {
  const customer = await requireCustomer(token);
  const normalized = normalizeCode(code);
  if (!normalized) throw new ApiError("أدخل كود الكوبون");

  const coupon = await Coupon.findOne({ code: normalized });
  if (!coupon) throw new ApiError("كود الكوبون غير صحيح", 404);
  assertCouponTiming(coupon);

  const used = await CouponRedemption.exists({ coupon: coupon._id, customer: customer._id });
  if (used) throw new ApiError("استخدمت هذا الكوبون من قبل على حسابك");

  const list = Array.isArray(lines) ? lines : [];
  if (!list.length) throw new ApiError("السلة فارغة");

  const productIds = list.map((line) => textValue(line.productId || line.product));
  const productById = await loadProductsByIds(productIds);

  let eligibleSubtotal = 0;
  let matchedLines = 0;
  for (const line of list) {
    const productId = textValue(line.productId || line.product);
    const quantity = Math.max(1, Math.floor(Number(line.quantity || line.qty) || 0));
    const product = productById.get(productId);
    if (!product || !lineMatchesCoupon(coupon, product)) continue;
    const unit = Number(product.price);
    if (!Number.isFinite(unit) || unit < 0) continue;
    eligibleSubtotal += unit * quantity;
    matchedLines += 1;
  }

  if (!matchedLines || eligibleSubtotal <= 0) {
    throw new ApiError("لا توجد منتجات في السلة ينطبق عليها هذا الكوبون");
  }

  const discountAmount = computeDiscount(coupon, eligibleSubtotal);
  if (discountAmount <= 0) throw new ApiError("قيمة الخصم غير صالحة لهذا الطلب");

  return {
    customerId: String(customer._id),
    coupon: serializeCoupon(coupon),
    code: coupon.code,
    name: coupon.name,
    eligibleSubtotal,
    discountAmount,
    matchedLines,
  };
}

export async function redeemCouponForOrder({ couponId, customerId, orderId, code, discountAmount }) {
  try {
    await CouponRedemption.create({
      coupon: couponId,
      customer: customerId,
      order: orderId,
      code,
      discountAmount,
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw new ApiError("استخدمت هذا الكوبون من قبل على حسابك");
    }
    throw error;
  }
  await Coupon.updateOne({ _id: couponId }, { $inc: { usedCount: 1 } });
}
