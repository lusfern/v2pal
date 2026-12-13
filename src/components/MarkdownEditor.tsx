import type { MarkdownStyle } from '@expensify/react-native-live-markdown';
import MarkdownTextInput from '@expensify/react-native-live-markdown/src/MarkdownTextInput';
import React, { useCallback, useEffect, useMemo, useRef, type RefObject } from 'react';
import {
  Platform,
  StyleSheet,
  type StyleProp,
  type TextInputInstance,
  type TextInputSelectionChangeEvent,
  type TextStyle,
} from 'react-native';

import { MarkdownToolbar } from '@/components/MarkdownToolbar';
import type {
  MarkdownFormatAction,
  MarkdownToolbarProps,
} from '@/components/MarkdownToolbar.types';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import {
  applySmartNewline,
  type EditorMutation,
  type EditorSelection,
} from '@/utils/markdownEditorActions';
import { parseStandardMarkdown } from '@/utils/markdownParser';

export { MarkdownToolbar, type MarkdownFormatAction, type MarkdownToolbarProps };

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

interface MarkdownEditorProps {
  inputRef?: RefObject<TextInputInstance | null>;
  value: string;
  onChangeText: (text: string) => void;
  onSelectionChange?: (selection: EditorSelection) => void;
  onSmartMutation?: (mutation: EditorMutation) => void;
  placeholder?: string;
  autoFocus?: boolean;
  style?: StyleProp<TextStyle>;
}

export function MarkdownEditor({
  inputRef,
  value,
  onChangeText,
  onSelectionChange,
  onSmartMutation,
  placeholder = '输入正文内容（选填，支持 Markdown 实时高亮）...',
  autoFocus = false,
  style,
}: MarkdownEditorProps) {
  const { colors, typography } = useAppTheme();
  const valueRef = useRef(value);

  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  const markdownStyle = useMemo<MarkdownStyle>(() => {
    const bodySize = typography.body.fontSize ?? 16;
    const codeSize = Math.max(13, bodySize - 2);

    return {
      syntax: {
        color: colors.textTertiary,
      },
      link: {
        color: colors.link,
      },
      h1: {
        fontSize: Math.round(bodySize * 1.28),
      },
      blockquote: {
        borderColor: colors.brand,
        borderWidth: 3,
        marginLeft: 2,
        paddingLeft: 10,
      },
      code: {
        fontFamily: MONO_FONT,
        fontSize: codeSize,
        color: colors.textPrimary,
        backgroundColor: colors.surface2,
        borderColor: colors.divider,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 4,
        borderStyle: 'solid',
        padding: 1,
      },
      pre: {
        fontFamily: MONO_FONT,
        fontSize: codeSize,
        color: colors.textPrimary,
        backgroundColor: colors.surface2,
        borderColor: colors.divider,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 6,
        borderStyle: 'solid',
        padding: 4,
      },
      mentionUser: {
        color: colors.brand,
        backgroundColor: `${colors.brand}18`,
        borderRadius: 4,
      },
    };
  }, [colors, typography.body.fontSize]);

  const handleChangeText = useCallback(
    (nextText: string) => {
      const smartMutation = applySmartNewline(valueRef.current, nextText);
      if (smartMutation) {
        valueRef.current = smartMutation.text;
        if (onSmartMutation) {
          onSmartMutation(smartMutation);
        } else {
          onChangeText(smartMutation.text);
          requestAnimationFrame(() => {
            inputRef?.current?.setSelection(
              smartMutation.selection.start,
              smartMutation.selection.end,
            );
          });
        }
        return;
      }
      valueRef.current = nextText;
      onChangeText(nextText);
    },
    [inputRef, onChangeText, onSmartMutation],
  );

  const handleSelectionChange = useCallback(
    (event: TextInputSelectionChangeEvent) => {
      onSelectionChange?.(event.nativeEvent.selection);
    },
    [onSelectionChange],
  );

  const baseFontSize = typography.body.fontSize ?? 16;
  const baseLineHeight = typography.body.lineHeight ?? 25;

  return (
    <MarkdownTextInput
      ref={inputRef}
      value={value}
      onChangeText={handleChangeText}
      onSelectionChange={handleSelectionChange}
      parser={parseStandardMarkdown}
      markdownStyle={markdownStyle}
      placeholder={placeholder}
      placeholderTextColor={colors.textTertiary}
      autoFocus={autoFocus}
      multiline
      scrollEnabled={false}
      textAlignVertical="top"
      style={[
        styles.editorInput,
        {
          color: colors.textPrimary,
          fontSize: baseFontSize,
          lineHeight: baseLineHeight,
        },
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  editorInput: {
    minHeight: 260,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xl,
  },
});
