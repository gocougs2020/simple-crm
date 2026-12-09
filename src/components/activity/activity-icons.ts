import { ChatBubbleLeftRightIcon, CheckCircleIcon, DocumentTextIcon, EnvelopeIcon, PhoneIcon, UsersIcon } from "@heroicons/react/24/outline";
import type { ActivityType } from "@/lib/constants";

/** The icon for each kind of activity. On its own, so tables and lists that show one don't load the composer with it. */
export const activityIcons: Record<ActivityType, typeof PhoneIcon> = {
  note: DocumentTextIcon,
  call: PhoneIcon,
  email: EnvelopeIcon,
  text: ChatBubbleLeftRightIcon,
  meeting: UsersIcon,
  task: CheckCircleIcon,
};
