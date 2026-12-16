import mongoose from "mongoose";

const imageSchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    public_id: { type: String, required: true },
    colorId: { type: String, default: null },
  },
  { _id: false },
);

const categorySchema = new mongoose.Schema(
  {
    nameAr: { type: String, required: true, trim: true },
    nameEn: { type: String, required: true, trim: true },
    descriptionAr: { type: String, required: true, trim: true },
    descriptionEn: { type: String, required: true, trim: true },
    parent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
      default: null,
    },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
    image: { type: imageSchema, default: null },
    sizeChart: { type: imageSchema, default: null },
  },
  { timestamps: true },
);

if (
  mongoose.models.Category &&
  (!mongoose.models.Category.schema.path("sizeChart") ||
    !mongoose.models.Category.schema.path("sortOrder"))
) {
  mongoose.deleteModel("Category");
}

const colorSchema = new mongoose.Schema(
  {
    nameAr: { type: String, required: true, trim: true },
    nameEn: { type: String, required: true, trim: true },
    hex: { type: String, required: true, default: "#1e201e" },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

const announcementSchema = new mongoose.Schema(
  {
    text: { type: String, default: "" },
    textAr: { type: String, default: "" },
    textEn: { type: String, default: "" },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true },
);

const sizeSchema = new mongoose.Schema(
  {
    nameAr: { type: String, required: true, trim: true },
    nameEn: { type: String, required: true, trim: true },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

const variantSchema = new mongoose.Schema(
  {
    size: { type: mongoose.Schema.Types.ObjectId, ref: "Size", default: null },
    color: { type: mongoose.Schema.Types.ObjectId, ref: "Color", default: null },
    stock: { type: Number, required: true, min: 0 },
  },
  { _id: true },
);

const detailTextSchema = new mongoose.Schema(
  {
    ar: { type: String, default: "" },
    en: { type: String, default: "" },
  },
  { _id: false },
);

const productSchema = new mongoose.Schema(
  {
    nameAr: { type: String, required: true, trim: true },
    nameEn: { type: String, required: true, trim: true },
    descriptionAr: { type: String, required: true, trim: true },
    descriptionEn: { type: String, required: true, trim: true },
    brandAr: { type: String, default: "" },
    brandEn: { type: String, default: "" },
    isSet: { type: Boolean, default: false },
    price: { type: Number, required: true, min: 0 },
    compareAtPrice: { type: Number, default: 0, min: 0 },
    stock: { type: Number, required: true, min: 0, default: 0 },
    details: {
      pockets: { type: detailTextSchema, default: () => ({}) },
      elastic: { type: detailTextSchema, default: () => ({}) },
      neckline: { type: detailTextSchema, default: () => ({}) },
      fabric: { type: detailTextSchema, default: () => ({}) },
    },
    category: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
      required: true,
    },
    isActive: { type: Boolean, default: true },
    images: { type: [imageSchema], default: [] },
    colors: [{ type: mongoose.Schema.Types.ObjectId, ref: "Color" }],
    sizes: [{ type: mongoose.Schema.Types.ObjectId, ref: "Size" }],
    variants: { type: [variantSchema], default: [] },
  },
  { timestamps: true },
);

categorySchema.index({ parent: 1, nameAr: 1 });
productSchema.index({ category: 1, createdAt: -1 });

export const Category =
  mongoose.models.Category || mongoose.model("Category", categorySchema);
export const Color =
  mongoose.models.Color || mongoose.model("Color", colorSchema);
export const Size = mongoose.models.Size || mongoose.model("Size", sizeSchema);
if (mongoose.models.Announcement && !mongoose.models.Announcement.schema.path("textEn")) {
  mongoose.deleteModel("Announcement");
}
export const Announcement =
  mongoose.models.Announcement ||
  mongoose.model("Announcement", announcementSchema);

const policySchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      enum: ["privacy", "returns", "about", "terms", "shipping"],
    },
    titleAr: { type: String, required: true, default: "" },
    titleEn: { type: String, required: true, default: "" },
    contentAr: { type: String, required: true, default: "" },
    contentEn: { type: String, required: true, default: "" },
  },
  { timestamps: true },
);

if (mongoose.models.Policy) {
  const keyPath = mongoose.models.Policy.schema.path("key");
  const allowed = keyPath?.enumValues || keyPath?.options?.enum || [];
  if (!allowed.includes("about") || !allowed.includes("terms") || !allowed.includes("shipping")) {
    mongoose.deleteModel("Policy");
  }
}
export const Policy =
  mongoose.models.Policy || mongoose.model("Policy", policySchema);

const orderItemSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", default: null },
    name: { type: String, default: "" },
    price: { type: Number, default: 0 },
    quantity: { type: Number, required: true, min: 1 },
    image: { type: String, default: "" },
    sizeId: { type: String, default: "" },
    colorId: { type: String, default: "" },
    sizeName: { type: String, default: "" },
    colorName: { type: String, default: "" },
    pantsSizeId: { type: String, default: "" },
    pantsSizeName: { type: String, default: "" },
  },
  { _id: false },
);

const orderSchema = new mongoose.Schema(
  {
    customerName: { type: String, required: true },
    customerPhone: { type: String, required: true },
    governorate: { type: String, required: true },
    detailedAddress: { type: String, required: true },
    transferPhone: { type: String, default: "" },
    paymentMethod: { type: String, enum: ["", "cod", "instapay", "vodafone"], default: "" },
    notes: { type: String, default: "" },
    items: { type: [orderItemSchema], default: [] },
    productsTotal: { type: Number, default: 0, min: 0 },
    discountAmount: { type: Number, default: 0, min: 0 },
    shippingFee: { type: Number, default: 0, min: 0 },
    embroideryNote: { type: String, default: "" },
    embroideryPrice: { type: Number, default: 0, min: 0 },
    payableTotal: { type: Number, default: 0, min: 0 },
    totalPrice: { type: Number, required: true, min: 0 },
    stockRestored: { type: Boolean, default: false },
    transferImage: { type: imageSchema, default: null },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: "Customer", default: null },
    coupon: { type: mongoose.Schema.Types.ObjectId, ref: "Coupon", default: null },
    couponCode: { type: String, default: "" },
    couponName: { type: String, default: "" },
    status: { type: String, enum: ["pending", "received", "cancelled", "completed"], default: "pending" },
    completedAt: { type: Date, default: null },
    whatsapp: {
      status: { type: String, default: "" },
      messageId: { type: String, default: "" },
      error: { type: String, default: "" },
      sentAt: { type: Date, default: null },
      reply: { type: String, default: "" },
      repliedAt: { type: Date, default: null },
    },
  },
  { timestamps: true },
);

const beonEventSchema = new mongoose.Schema(
  {
    event: { type: String, default: "" },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    matchedOrder: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      default: null,
    },
    reply: { type: String, default: "" },
  },
  { timestamps: true },
);

orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ customerPhone: 1, createdAt: -1 });

if (mongoose.models.Product) {
  try {
    const imagesPath = mongoose.models.Product.schema.path("images");
    const imageColor =
      imagesPath?.schema?.path("colorId") ||
      imagesPath?.caster?.schema?.path("colorId") ||
      imagesPath?.$embeddedSchemaType?.schema?.path("colorId");
    if (!mongoose.models.Product.schema.path("brandAr") || !imageColor) {
      mongoose.deleteModel("Product");
    }
  } catch {
    mongoose.deleteModel("Product");
  }
}
export const Product =
  mongoose.models.Product || mongoose.model("Product", productSchema);
if (
  mongoose.models.Order &&
  (!mongoose.models.Order.schema.path("paymentMethod") ||
    !mongoose.models.Order.schema.path("stockRestored") ||
    !mongoose.models.Order.schema.path("discountAmount") ||
    !mongoose.models.Order.schema.path("status").enumValues.includes("cancelled"))
) {
  mongoose.deleteModel("Order");
}
export const Order = mongoose.models.Order || mongoose.model("Order", orderSchema);

const couponSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true, uppercase: true, unique: true },
    discountType: { type: String, enum: ["percent", "fixed"], required: true },
    discountValue: { type: Number, required: true, min: 0 },
    appliesTo: { type: String, enum: ["all", "category", "product"], default: "all" },
    category: { type: mongoose.Schema.Types.ObjectId, ref: "Category", default: null },
    product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", default: null },
    startsAt: { type: Date, default: null },
    endsAt: { type: Date, default: null },
    isActive: { type: Boolean, default: true },
    maxUses: { type: Number, default: null, min: 1 },
    usedCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

couponSchema.index({ isActive: 1, startsAt: 1, endsAt: 1 });

const couponRedemptionSchema = new mongoose.Schema(
  {
    coupon: { type: mongoose.Schema.Types.ObjectId, ref: "Coupon", required: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: "Customer", required: true },
    order: { type: mongoose.Schema.Types.ObjectId, ref: "Order", required: true },
    code: { type: String, required: true, trim: true, uppercase: true },
    discountAmount: { type: Number, required: true, min: 0 },
  },
  { timestamps: true },
);

couponRedemptionSchema.index({ coupon: 1, customer: 1 }, { unique: true });
couponRedemptionSchema.index({ order: 1 }, { unique: true });

if (mongoose.models.Coupon && !mongoose.models.Coupon.schema.path("maxUses")) {
  mongoose.deleteModel("Coupon");
}
export const Coupon = mongoose.models.Coupon || mongoose.model("Coupon", couponSchema);
export const CouponRedemption =
  mongoose.models.CouponRedemption || mongoose.model("CouponRedemption", couponRedemptionSchema);
export const BeonEvent =
  mongoose.models.BeonEvent || mongoose.model("BeonEvent", beonEventSchema);

const cartItemSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    productId: { type: String, default: "" },
    name: { type: String, default: "" },
    image: { type: String, default: "" },
    price: { type: Number, default: 0 },
    qty: { type: Number, default: 1, min: 1 },
    sizeId: { type: String, default: null },
    colorId: { type: String, default: null },
    pantsSizeId: { type: String, default: null },
    topSizeName: { type: String, default: "" },
    pantsSizeName: { type: String, default: "" },
    sizeName: { type: String, default: "" },
    colorName: { type: String, default: "" },
    maxStock: { type: Number, default: null },
  },
  { _id: false },
);

const customerSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    phone: { type: String, default: "", trim: true },
    passwordHash: { type: String, required: true },
    favorites: { type: [String], default: [] },
    cart: { type: [cartItemSchema], default: [] },
    sessionTokenHash: { type: String, default: null, index: true },
    resetCodeHash: { type: String, default: null },
    resetExpires: { type: Date, default: null },
  },
  { timestamps: true },
);

if (mongoose.models.Customer && !mongoose.models.Customer.schema.path("cart")) {
  mongoose.deleteModel("Customer");
}
export const Customer =
  mongoose.models.Customer || mongoose.model("Customer", customerSchema);

const storeSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: "store" },
    shopPageSize: { type: Number, default: 12, min: 3, max: 48 },
  },
  { timestamps: true },
);

export const StoreSettings =
  mongoose.models.StoreSettings || mongoose.model("StoreSettings", storeSettingsSchema);
