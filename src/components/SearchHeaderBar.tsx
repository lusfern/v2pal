import type { ComponentRef, RefObject } from 'react';
import type { TextInput } from 'react-native';

export type SearchHeaderInputInstance = ComponentRef<typeof TextInput>;

export interface SearchHeaderBarProps {
  inputRef: RefObject<SearchHeaderInputInstance | null>;
  value: string;
  placeholder: string;
  showBackButton: boolean;
  onBack: () => void;
  onFocus: () => void;
  onChangeText: (text: string) => void;
  onSubmit: (text: string) => void;
  onClear: () => void;
}

export function SearchHeaderBar(_props: SearchHeaderBarProps) {
  return null;
}
