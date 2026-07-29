export interface CommandItem {
  id: string;
  label: string;
  description?: string;
  shortcut?: readonly string[];
  disabled?: boolean;
}
