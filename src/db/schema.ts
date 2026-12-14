import { relations, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const businessSettings = pgTable('business_settings', {
  id: uuid('id').defaultRandom().primaryKey(),
  businessName: text('business_name').notNull().default('Sri Kumaran Chits'),
  tagline: text('tagline').notNull().default('Trust Today. Wealth Tomorrow.'),
  logoFileId: uuid('logo_file_id'),
  address: text('address').notNull().default(''),
  contactNumber: text('contact_number').notNull().default(''),
  email: text('email').notNull().default(''),
  currency: text('currency').notNull().default('INR'),
  interestRate: numeric('interest_rate', { precision: 5, scale: 2 }).notNull().default('1.40'),
  defaultOwnerCommission: numeric('default_owner_commission', { precision: 14, scale: 2 })
    .notNull()
    .default('2000.00'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const customers = pgTable(
  'customers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    fullName: text('full_name').notNull(),
    phone: text('phone').notNull(),
    email: text('email'),
    address: text('address').notNull().default(''),
    nomineeName: text('nominee_name').notNull().default(''),
    nomineeContact: text('nominee_contact').notNull().default(''),
    occupation: text('occupation').notNull().default(''),
    notes: text('notes').notNull().default(''),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('customers_phone_idx').on(table.phone),
    index('customers_name_idx').on(table.fullName),
  ],
);

export const profiles = pgTable(
  'profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email').notNull(),
    fullName: text('full_name').notNull().default(''),
    phone: text('phone').notNull().default(''),
    role: text('role').notNull().default('customer'), // 'owner' | 'admin' | 'customer'
    status: text('status').notNull().default('pending'), // 'active' | 'pending' | 'suspended'
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    requestedChitGroupId: uuid('requested_chit_group_id').references(
      (): AnyPgColumn => chitGroups.id,
      {
        onDelete: 'set null',
      },
    ),
    requestedSlotType: text('requested_slot_type'), // 'full' | 'joint' | null
    registrationNote: text('registration_note').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('profiles_email_idx').on(table.email),
    index('profiles_customer_idx').on(table.customerId),
    check('profiles_role_check', sql`${table.role} IN ('owner', 'admin', 'customer')`),
    check('profiles_status_check', sql`${table.status} IN ('active', 'pending', 'suspended')`),
    check(
      'profiles_requested_slot_type_check',
      sql`${table.requestedSlotType} IS NULL OR ${table.requestedSlotType} IN ('full', 'joint')`,
    ),
  ],
);

export const adminInvitations = pgTable(
  'admin_invitations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull().unique(),
    fullName: text('full_name').notNull().default(''),
    role: text('role').notNull().default('admin'), // 'owner' | 'admin'
    invitedByProfileId: uuid('invited_by_profile_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('admin_invitations_role_check', sql`${table.role} IN ('owner', 'admin')`),
  ],
);

export const chitGroups = pgTable(
  'chit_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull().unique(),
    chitAmount: numeric('chit_amount', { precision: 14, scale: 2 }).notNull(),
    durationMonths: integer('duration_months').notNull(),
    totalSlots: integer('total_slots').notNull(),
    startDate: text('start_date').notNull(), // YYYY-MM-DD
    monthlyDueDay: integer('monthly_due_day').notNull(), // 1..28
    auctionDay: integer('auction_day').notNull(), // 1..28
    ownerCommission: numeric('owner_commission', { precision: 14, scale: 2 })
      .notNull()
      .default('2000.00'),
    interestRate: numeric('interest_rate', { precision: 5, scale: 2 }).notNull().default('1.40'),
    chitType: text('chit_type').notNull().default('auction'), // 'auction' | 'fixed'
    status: text('status').notNull().default('Upcoming'), // 'Upcoming' | 'Registration Open' | 'Active' | 'Completed' | 'Closed'
    isArchived: boolean('is_archived').notNull().default(false),
    notes: text('notes').notNull().default(''),
    createdBy: uuid('created_by').references(() => profiles.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('chit_groups_status_idx').on(table.status),
    check('chit_groups_amount_pos', sql`${table.chitAmount} > 0`),
    check('chit_groups_duration_pos', sql`${table.durationMonths} >= 1`),
    check('chit_groups_slots_pos', sql`${table.totalSlots} >= 1`),
    check('chit_groups_due_day_range', sql`${table.monthlyDueDay} BETWEEN 1 AND 28`),
    check('chit_groups_auction_day_range', sql`${table.auctionDay} BETWEEN 1 AND 28`),
    check('chit_groups_commission_nonneg', sql`${table.ownerCommission} >= 0`),
    check('chit_groups_type_check', sql`${table.chitType} IN ('auction', 'fixed')`),
    check(
      'chit_groups_status_check',
      sql`${table.status} IN ('Upcoming', 'Registration Open', 'Active', 'Completed', 'Closed')`,
    ),
  ],
);

export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    chitGroupId: uuid('chit_group_id')
      .notNull()
      .references(() => chitGroups.id, { onDelete: 'restrict' }),
    membershipNumber: integer('membership_number').notNull(),
    joiningDate: text('joining_date').notNull(), // YYYY-MM-DD
    status: text('status').notNull().default('Active'), // 'Active' | 'Pending' | 'Completed' | 'Withdrawn'
    notes: text('notes').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('memberships_group_number_uniq').on(table.chitGroupId, table.membershipNumber),
    index('memberships_group_idx').on(table.chitGroupId),
    check('memberships_number_pos', sql`${table.membershipNumber} >= 1`),
    check(
      'memberships_status_check',
      sql`${table.status} IN ('Active', 'Pending', 'Completed', 'Withdrawn')`,
    ),
  ],
);

// Enforces maximum TWO joint customers per membership slot at the database level via
// slot_position IN (1, 2) combined with unique(membership_id, slot_position).
export const membershipCustomers = pgTable(
  'membership_customers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => memberships.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    slotPosition: integer('slot_position').notNull(), // strictly 1 or 2
    isPrimary: boolean('is_primary').notNull().default(true),
    addedAt: timestamp('added_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('mc_membership_customer_uniq').on(table.membershipId, table.customerId),
    uniqueIndex('mc_membership_slot_position_uniq').on(table.membershipId, table.slotPosition),
    index('mc_customer_idx').on(table.customerId),
    index('mc_membership_idx').on(table.membershipId),
    check('mc_slot_position_max_two', sql`${table.slotPosition} IN (1, 2)`),
  ],
);

export const auctions = pgTable(
  'auctions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    chitGroupId: uuid('chit_group_id')
      .notNull()
      .references(() => chitGroups.id, { onDelete: 'restrict' }),
    monthNumber: integer('month_number').notNull(),
    scheduledDate: text('scheduled_date').notNull(), // YYYY-MM-DD
    dueDate: text('due_date').notNull(), // YYYY-MM-DD
    actualAuctionDate: text('actual_auction_date'),
    status: text('status').notNull().default('Scheduled'), // 'Scheduled' | 'Finalized'
    winningMembershipId: uuid('winning_membership_id').references(() => memberships.id, {
      onDelete: 'restrict',
    }),
    winningCustomersSnapshot: text('winning_customers_snapshot'),
    isSpecialMonth: boolean('is_special_month').notNull().default(false),
    chitAmountSnapshot: numeric('chit_amount_snapshot', { precision: 14, scale: 2 }),
    totalSlotsSnapshot: integer('total_slots_snapshot'),
    durationMonthsSnapshot: integer('duration_months_snapshot'),
    interestRateSnapshot: numeric('interest_rate_snapshot', { precision: 5, scale: 2 }),
    interestAmount: numeric('interest_amount', { precision: 14, scale: 2 }),
    discountAmount: numeric('discount_amount', { precision: 14, scale: 2 }),
    afterDiscountAmount: numeric('after_discount_amount', { precision: 14, scale: 2 }),
    monthlyPayPerSlot: numeric('monthly_pay_per_slot', { precision: 14, scale: 2 }),
    ownerCommission: numeric('owner_commission', { precision: 14, scale: 2 }),
    cashInHand: numeric('cash_in_hand', { precision: 14, scale: 2 }),
    winningBidAmount: numeric('winning_bid_amount', { precision: 14, scale: 2 }),
    extractedBidsJson: text('extracted_bids_json'),
    remarks: text('remarks').notNull().default(''),
    finalizedBy: uuid('finalized_by').references(() => profiles.id, { onDelete: 'set null' }),
    finalizedAt: timestamp('finalized_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('auctions_group_month_uniq').on(table.chitGroupId, table.monthNumber),
    index('auctions_group_idx').on(table.chitGroupId),
    index('auctions_status_date_idx').on(table.status, table.scheduledDate),
    check('auctions_month_pos', sql`${table.monthNumber} >= 1`),
    check('auctions_status_check', sql`${table.status} IN ('Scheduled', 'Finalized')`),
  ],
);

export const uploadedFiles = pgTable(
  'uploaded_files',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    category: text('category').notNull(), // 'logo' | 'payment_receipt' | 'payout_proof'
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    dataBase64: text('data_base64').notNull(),
    membershipId: uuid('membership_id').references(() => memberships.id, { onDelete: 'set null' }),
    uploadedBy: uuid('uploaded_by').references(() => profiles.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('uploaded_files_membership_idx').on(table.membershipId),
    check(
      'uploaded_files_category_check',
      sql`${table.category} IN ('logo', 'payment_receipt', 'payout_proof')`,
    ),
  ],
);

export const paymentRecords = pgTable(
  'payment_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    chitGroupId: uuid('chit_group_id')
      .notNull()
      .references(() => chitGroups.id, { onDelete: 'restrict' }),
    auctionId: uuid('auction_id')
      .notNull()
      .references(() => auctions.id, { onDelete: 'restrict' }),
    monthNumber: integer('month_number').notNull(),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => memberships.id, { onDelete: 'restrict' }),
    paidByCustomerId: uuid('paid_by_customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    paymentDate: text('payment_date').notNull(), // YYYY-MM-DD
    paymentMethod: text('payment_method').notNull(), // 'Cash' | 'UPI' | 'Bank Transfer' | 'Other'
    referenceNumber: text('reference_number').notNull().default(''),
    remarks: text('remarks').notNull().default(''),
    receiptFileId: uuid('receipt_file_id').references(() => uploadedFiles.id, {
      onDelete: 'set null',
    }),
    isOverpaymentApproved: boolean('is_overpayment_approved').notNull().default(false),
    excessHandling: text('excess_handling').notNull().default(''),
    recordedBy: uuid('recorded_by').references(() => profiles.id, { onDelete: 'set null' }),
    updatedBy: uuid('updated_by').references(() => profiles.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('payments_group_month_idx').on(table.chitGroupId, table.monthNumber),
    index('payments_membership_idx').on(table.membershipId),
    index('payments_auction_idx').on(table.auctionId),
    index('payments_date_idx').on(table.paymentDate),
    check('payments_amount_pos', sql`${table.amount} > 0`),
    check(
      'payments_method_check',
      sql`${table.paymentMethod} IN ('Cash', 'UPI', 'Bank Transfer', 'Other')`,
    ),
  ],
);

export const payoutRecords = pgTable(
  'payout_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    chitGroupId: uuid('chit_group_id')
      .notNull()
      .references(() => chitGroups.id, { onDelete: 'restrict' }),
    auctionId: uuid('auction_id')
      .notNull()
      .references(() => auctions.id, { onDelete: 'restrict' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => memberships.id, { onDelete: 'restrict' }),
    paidToCustomerId: uuid('paid_to_customer_id').references(() => customers.id, {
      onDelete: 'restrict',
    }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    payoutDate: text('payout_date').notNull(), // YYYY-MM-DD
    paymentMethod: text('payment_method').notNull().default('Bank Transfer'),
    referenceNumber: text('reference_number').notNull().default(''),
    remarks: text('remarks').notNull().default(''),
    proofFileId: uuid('proof_file_id').references(() => uploadedFiles.id, {
      onDelete: 'set null',
    }),
    recordedBy: uuid('recorded_by').references(() => profiles.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('payouts_auction_idx').on(table.auctionId),
    index('payouts_membership_idx').on(table.membershipId),
    index('payouts_group_idx').on(table.chitGroupId),
    check('payouts_amount_pos', sql`${table.amount} > 0`),
    check(
      'payouts_method_check',
      sql`${table.paymentMethod} IN ('Cash', 'UPI', 'Bank Transfer', 'Other')`,
    ),
  ],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorProfileId: uuid('actor_profile_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    actorName: text('actor_name').notNull().default('System'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull().default(''),
    summary: text('summary').notNull(),
    detailsJson: text('details_json').notNull().default('{}'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('audit_logs_created_idx').on(table.createdAt)],
);

export const membershipsRelations = relations(memberships, ({ one, many }) => ({
  chitGroup: one(chitGroups, {
    fields: [memberships.chitGroupId],
    references: [chitGroups.id],
  }),
  members: many(membershipCustomers),
}));

export const membershipCustomersRelations = relations(membershipCustomers, ({ one }) => ({
  membership: one(memberships, {
    fields: [membershipCustomers.membershipId],
    references: [memberships.id],
  }),
  customer: one(customers, {
    fields: [membershipCustomers.customerId],
    references: [customers.id],
  }),
}));
