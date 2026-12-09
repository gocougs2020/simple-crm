import { ChatBubbleLeftRightIcon, CheckCircleIcon, DocumentTextIcon, EnvelopeIcon, PhoneIcon, UsersIcon } from "@heroicons/react/24/outline";
import type { ActivityType } from "@/lib/constants";

/** Each activity type's icon. On its own so tables and lists that show one don't load the composer. */
export const activityIcons: Record<ActivityType, typeof PhoneIcon> = {
  note: DocumentTextIcon,
  call: PhoneIcon,
  email: EnvelopeIcon,
  text: ChatBubbleLeftRightIcon,
  meeting: UsersIcon,
  task: CheckCircleIcon,
};
