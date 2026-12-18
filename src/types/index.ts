export type UserRole = 'owner' | 'admin' | 'customer';
export type ProfileStatus = 'active' | 'pending' | 'suspended';
export type ChitStatus = 'Upcoming' | 'Registration Open' | 'Active' | 'Completed' | 'Closed';
export type ChitType = 'auction' | 'fixed';
export type MembershipStatus = 'Active' | 'Pending' | 'Completed' | 'Withdrawn';
export type AuctionStatus = 'Scheduled' | 'Finalized';
export type PaymentMethod = 'Cash' | 'UPI' | 'Bank Transfer' | 'Other';
export type PaymentStatus = 'Paid' | 'Partially Paid' | 'Not Paid' | 'Overdue';
export type PayoutStatus = 'Pending' | 'Partially Paid' | 'Paid';

export interface ExtractedBidItem {
  participantName: string;
  rawAmount: number;
  discountAmount: number;
  rawLine?: string;
  matchedMembershipId: string | null;
  matchedSlotNumber: number | null;
  matchedMemberName: string | null;
  confidence: 'high' | 'medium' | 'low' | 'none';
  score: number;
  alreadyWon?: boolean;
  isJoint?: boolean;
}

export interface ParsedAuctionProofResult {
  bidMode: 'discount' | 'payout';
  notes: string;
  bids: ExtractedBidItem[];
  winningBidIndex: number;
  suggestedWinningMembershipId: string | null;
  suggestedWinningBidAmount: string | null;
  allBidsSummary: string;
  preview: AuctionItem['preview'] | null;
}

export interface BusinessSettings {
  id: string;
  businessName: string;
  tagline: string;
  logoFileId: string | null;
  logoUrl: string;
  address: string;
  contactNumber: string;
  email: string;
  currency: string;
  interestRate: string;
  defaultOwnerCommission: string;
}

export type RequestedSlotType = 'full' | 'joint';

export interface PublicChitGroupItem {
  id: string;
  name: string;
  chitType: ChitType;
  chitTypeLabel: 'Fixed' | 'Auction';
  chitAmount: string;
  durationMonths: number;
  totalSlots: number;
  filledSlots: number;
  openSlots: number;
  startDate: string;
  status: ChitStatus;
}

export interface UserProfile {
  id: string;
  uid: string;
  email: string;
  fullName: string;
  phone: string;
  role: UserRole;
  status: ProfileStatus;
  customerId: string | null;
  requestedChitGroupId?: string | null;
  requestedSlotType?: RequestedSlotType | null;
  registrationNote: string;
  customerName?: string | null;
}

export interface CustomerSummary {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  address: string;
  nomineeName: string;
  nomineeContact: string;
  occupation: string;
  notes: string;
  isActive: boolean;
  membershipCount?: number;
  hasLinkedLogin?: boolean;
  createdAt: string;
}

export interface MembershipCustomerLink {
  linkId: string;
  customerId: string;
  fullName: string;
  phone: string;
  email: string | null;
  slotPosition: number;
  isPrimary: boolean;
  isActive: boolean;
}

export interface MembershipItem {
  id: string;
  chitGroupId: string;
  chitGroupName?: string;
  chitAmount?: string;
  durationMonths?: number;
  chitStatus?: ChitStatus;
  chitType?: ChitType;
  membershipNumber: number;
  joiningDate: string;
  status: MembershipStatus;
  notes: string;
  isJoint: boolean;
  hasWon?: boolean;
  wonMonthNumber?: number | null;
  customers: MembershipCustomerLink[];
}

export interface ChitGroupItem {
  id: string;
  name: string;
  chitAmount: string;
  durationMonths: number;
  totalSlots: number;
  startDate: string;
  monthlyDueDay: number;
  auctionDay: number;
  ownerCommission: string;
  interestRate: string;
  chitType: ChitType;
  status: ChitStatus;
  isArchived: boolean;
  notes: string;
  filledSlots: number;
  individualCustomerCount: number;
  finalizedAuctions: number;
  totalExpected: string;
  totalCollected: string;
  createdAt: string;
}

export interface AuctionItem {
  id: string;
  chitGroupId: string;
  chitGroupName: string;
  chitType: ChitType;
  chitAmount: string;
  totalSlots: number;
  durationMonths: number;
  configuredCommission: string;
  monthNumber: number;
  scheduledDate: string;
  dueDate: string;
  actualAuctionDate: string | null;
  status: AuctionStatus;
  winningMembershipId: string | null;
  winningMembershipNumber: number | null;
  winningCustomersSnapshot: string | null;
  recipientSummary?: {
    slotNumber: number;
    membershipId: string | null;
    names: string | null;
    isJoint: boolean;
    isWithdrawn: boolean;
    isReassigned: boolean;
  };
  isSpecialMonth: boolean;
  chitAmountSnapshot: string | null;
  totalSlotsSnapshot: number | null;
  durationMonthsSnapshot: number | null;
  interestRateSnapshot: string | null;
  interestAmount: string | null;
  discountAmount: string | null;
  afterDiscountAmount: string | null;
  monthlyPayPerSlot: string | null;
  ownerCommission: string | null;
  cashInHand: string | null;
  winningBidAmount: string | null;
  extractedBids: ExtractedBidItem[];
  remarks: string;
  finalizedAt: string | null;
  preview: {
    interestAmount: string;
    discountMultiplier: number;
    discountAmount: string;
    dividendPerSlot?: string;
    afterDiscountAmount: string;
    monthlyPayPerSlot: string;
    ownerCommission: string;
    cashInHand: string;
    isSpecialMonth: boolean;
    specialMonthReason: string | null;
  };
}

export interface PaymentEntry {
  id: string;
  chitGroupId: string;
  chitGroupName: string;
  auctionId: string;
  monthNumber: number;
  membershipId: string;
  membershipNumber: number;
  paidByCustomerId: string;
  paidByCustomerName: string;
  amount: string;
  paymentDate: string;
  paymentMethod: PaymentMethod;
  referenceNumber: string;
  remarks: string;
  receiptFileId: string | null;
  receiptFileName: string | null;
  isOverpaymentApproved: boolean;
  excessHandling: string;
  recordedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MembershipCollectionRow {
  membershipId: string;
  membershipNumber: number;
  membershipStatus: MembershipStatus;
  isJoint: boolean;
  customers: Array<{
    customerId: string;
    fullName: string;
    phone: string;
    isActive: boolean;
    slotPosition: number;
  }>;
  expectedAmount: string;
  perMemberExpectedAmount?: string;
  totalPaid: string;
  remainingBalance: string;
  excessAmount: string;
  status: PaymentStatus;
  lastPaymentDate: string | null;
  payments: PaymentEntry[];
}

export interface PayoutEntry {
  id: string;
  chitGroupId: string;
  chitGroupName: string;
  auctionId: string;
  monthNumber: number;
  membershipId: string;
  membershipNumber: number;
  paidToCustomerId: string | null;
  paidToCustomerName: string | null;
  amount: string;
  payoutDate: string;
  paymentMethod: PaymentMethod;
  referenceNumber: string;
  remarks: string;
  proofFileId: string | null;
  proofFileName: string | null;
  recordedByName: string | null;
  createdAt: string;
}

export interface WinnerPayoutSummaryRow {
  auctionId: string;
  chitGroupId: string;
  chitGroupName: string;
  monthNumber: number;
  auctionDate: string;
  membershipId: string;
  membershipNumber: number;
  winnerNames: string;
  winnerCustomers: Array<{
    customerId: string;
    fullName: string;
    phone: string;
  }>;
  isJoint?: boolean;
  cashInHand: string;
  perMemberCashInHand?: string;
  totalPaid: string;
  remainingBalance: string;
  excessAmount: string;
  status: PayoutStatus;
  payouts: PayoutEntry[];
}

export interface AuditLogItem {
  id: string;
  actorName: string;
  action: string;
  entityType: string;
  summary: string;
  createdAt: string;
}

export interface AdminAccountItem {
  id: string;
  email: string;
  fullName: string;
  role: 'owner' | 'admin';
  status: ProfileStatus;
  type: 'account' | 'invitation';
  createdAt: string;
}

export interface PendingLoginItem {
  id: string;
  email: string;
  fullName: string;
  phone: string;
  registrationNote: string;
  requestedChitGroupId: string | null;
  requestedChitGroupName: string | null;
  requestedChitGroupType: ChitType | null;
  requestedSlotType: RequestedSlotType | null;
  status: ProfileStatus;
  createdAt: string;
}

export type AiImportDocType = 'schedule' | 'bids' | 'payments';

export interface AiImportedRow {
  id: string;
  included: boolean;
  memberName: string;
  slotNumber: number | null;
  monthNumber: number | null;
  amount: string;
  discountOrBid: string;
  paymentDate: string;
  paymentMethod: PaymentMethod;
  isWinner: boolean;
  notes: string;
  matchedMembershipId: string | null;
  matchedCustomerId: string | null;
  matchedMemberName: string | null;
  matchConfidence: 'high' | 'medium' | 'low' | 'none';
}

export interface AiScheduleImportParseResponse {
  detectedType: AiImportDocType;
  suggestedGroupId: string | null;
  summaryNotes: string;
  rows: AiImportedRow[];
}

