// Mock screen controllers: what the game would feed a screen's bindings and engine factories.
// Names follow vanilla 1.26.50.4 (server_form.json, hud_screen.json, chest_screen.json) and guide chapter 10.

import { num } from './expr.js';

export const SCREENS = {
  server_form: { root: 'server_form.third_party_server_screen', label: 'Server form (action/modal)' },
  hud: { root: 'hud.hud_screen', label: 'HUD' },
  chest: { root: 'chest.small_chest_screen', label: 'Chest screen' },
  npc: { root: 'npc_interact.npc_screen', label: 'NPC dialogue' },
};

const WINDOWS_CLIENT = {
  $is_pregame: false,
  $win10_edition: true, $pocket_edition: false, $console_edition: false, $is_console: false, $is_desktop: true,
  $microsoft_os: true, $ms_platform: true,
  $is_android: false, $is_ios: false, $apple_os: false, $google_os: false, $nx_os: false, $is_ps4: false,
  $thirdpartyconsole: false, $hide_xbox_live_icon: false,
  $build_platform_UWP: false, $pre_release: false, $beta_build: false, $creator_build: false, $is_preview_app: false, $is_publish: true,
  $is_holographic: false, $supports_hand_controllers: false, $gear_vr: false, $oculus_rift: false, $psvr: false,
  $is_living_room_mode: false, $is_reality_mode: false, $is_mobile_vr: false, $fire_tv: false, $is_settopbox: false,
  $is_windows_10_mobile: false, $is_win10_arm: false,
  $device_must_be_removed_for_xbl_signin: false, $built_with_ore_ui_docs_and_tests: false,
  $supports_add_friend: true, $is_xboxlive_enabled: true, $test_infrastructure_disabled: true, $new_video_settings: true,
  $is_improve_input_response_platform_supported: true, $is_dynamic_textures_platform_supported: true,
  // the rest of the 88 globals the Windows client fills (bedrock-research FILE-29, Windows 1.26.65.1 code). Edition
  // strings and service answers are taken for a plain signed-in Windows client in a world; values not read off the
  // client are marked by the comment after them
  $education_edition: false, $store_disabled: false, $osx_edition: false, $is_chromebook: false,
  $disable_gamertag_controls: false, $xbox_one: false, $is_ps5: false, $image_picking_not_supported: false,
  $is_secondary_client: false, $ignore_3rd_party_servers: false, $ignore_add_servers: false, // service, assumed
  $is_on_3p_server: false, // assumed: a world, not a featured server
  $is_creative_enabled: true, $is_multiplayer_enabled: true, $is_packs_enabled: true, $is_server_enabled: true,
  $is_store_enabled: true, $is_seeds_enabled: true, // flag set, assumed all on
  // safe zone strips: vanilla uses them as a control size, so a desktop window with no safe zone gives zero-thick strips
  $top_vertical_safezone_size: ['100%', 0], $bottom_vertical_safezone_size: ['100%', 0], $left_horizontal_safezone_size: [0, '100%'], $right_horizontal_safezone_size: [0, '100%'],
  $is_editor_mode_enabled: false, $is_editor_playtest_roundtrip: false, $edu_save_to_cloud_on: false,
  $edu_save_to_cloud_general_toggle_on: false, $screen_transitions_enabled: true, $trial: false,
  $can_quit: true, $can_splitscreen: false, $requires_xbl_signin_to_play: false, $supports_clipboard_set: true,
  $supports_share: false, $supports_xbl_achievements: true, $file_picking_supported: true,
  $use_normalized_font_size: false, $is_low_memory_device: false, $is_realms_enabled: true,
  $multiplayer_requires_live_gold: false, $vibration_supported: false, $world_archive_support: true, // service, assumed
};

export const PLATFORMS = {
  desktop: { ...WINDOWS_CLIENT, $desktop_screen: true, $pocket_screen: false, $game_pad: false, $mouse: true, $touch: false },
  pocket: { ...WINDOWS_CLIENT, $win10_edition: false, $is_desktop: false, $microsoft_os: false, $ms_platform: false, $is_android: true, $google_os: true, $desktop_screen: false, $pocket_screen: true, $touch: true, $is_pregame: false, $win10_edition: false, $pocket_edition: true, $console_edition: false, $is_console: false, $is_desktop: false, $game_pad: false, $mouse: false },
};

// Variables a screen's controller puts in that screen's own variable map (bedrock-research "screen-only variables").
// The values are a typical case picked by hand, not read off the client; they only keep vanilla screens from
// reading an unset $name. A screen not listed here gets none.
export const SCREEN_VARS = {
  'add_external_server.add_external_server_screen': { $edit_mode: false },
  'invite.invite_screen': { $is_inviting_to_realm: false, $hide_err_message: true },
  'local_world_picker.local_world_picker_screen': { $local_world_upload: false, $auto_fetch_legacy_worlds: false },
  'play.play_screen': { $local_world_upload: false, $auto_fetch_legacy_worlds: false },
  'non_xbl_user_management.user_confirm_dialog_screen': { $two_buttons_visible: true, $single_button_visible: false, $no_buttons_visible: false },
  'npc_interact.npc_screen': { $is_worldbuilder: false },
  'patch_notes.patch_notes_screen': { $show_button: true },
  'patch_notes.sunsetting_screen': { $show_button: true },
  'pause.pause_screen': { $ignore_edu_pause: true, $is_big_screen: true, $pause_menu_icon_settings_layout: false, $platform_icons_visible: false, $has_edu_external_link: false, $store_button_text: 'menu.store', $unlock_full_game_button_text: 'menu.unlockFullGame', $achievements_button_focus: false, $feedback_button_focus: false, $profile_button_focus: false },
  'realms_create.realms_create_screen': { $hide_duration: false, $hide_tier: false },
  'realms_settings.settings_screen': { $realm_no_world_edit: false },
  'settings_common.dynamic_dialog_screen': { $realm_no_world_edit: false },
  'start.start_screen': { $featured_world_ignored: true, $unlock_full_game_button_ignored: true, $edu_feedback_ignored: true },
  'store_search.store_search_screen': { $content_cards_enabled: false },
  'trade2.trade_screen': { $second_item_slot_ignored: false },
  'virtual_container.virtual_container_screen': { $container_rows_1: false, $container_rows_2: false, $container_rows_3: true, $container_rows_4: false, $container_rows_5: false, $container_rows_6: false },
};

// Flags the real screen controller answers true on these screens; without them the
// "unknown global #visible is false" assumption would hide e.g. the close button.
export const ENGINE_FLAGS = { '#close_button_visible': true };

// form: { kind: 'action'|'modal', title, body, buttons: [{ text, texture }], rows: [{ type, text, ... }] }
export function serverFormHost(form) {
  const buttons = form.buttons || [];
  if (form.kind === 'modal') {
    // the server's custom_form (NB-840, NB-842, NB-844); the server's own "modal" type is a different popup
    const rows = form.rows || [];
    // the request carries #submit_text only when the form has a submit text (NB-840)
    const bag = { '#title_text': form.title ?? '', ...(form.submit != null && { '#submit_text': form.submit }) };
    return {
      globals: {
        ...ENGINE_FLAGS, '#title_text': form.title ?? '', '#submit_text': form.submit ?? 'Submit',
        '#submit_button_visible': true,
        // an array of the row types, not a count: each type picks the row's control_id (NB-844)
        '#custom_form_length': rows.map((r) => r.type),
      },
      collections: {
        custom_form: rows.map((r) => ({
          role: r.type,
          '#custom_text': r.text ?? '', '#custom_tooltip_text': r.tooltip ?? '',
          '#custom_toggle_state': !!r.value, '#custom_toggle_enabled': r.enabled ?? true,
          '#custom_slider_text': r.text ?? '', '#custom_slider_value': r.value ?? 0, '#custom_slider_enabled': r.enabled ?? true,
          '#custom_slider_step_text': r.text ?? '', '#custom_slider_step_value': r.value ?? 0, '#custom_slider_steps': (r.options || []).length,
          '#custom_input_text': r.value ?? '', '#custom_placeholder_text': r.placeholder ?? '', '#custom_input_enabled': r.enabled ?? true,
          // the text of the selected option (NB-844); #custom_dropdown is whether the list is open
          '#dropdown_option_text': (r.options || [])[r.value ?? 0] ?? '', '#custom_dropdown': false,
          '#custom_dropdown_length': (r.options || []).length,
        })),
      },
      factories: { server_form_factory: { roles: ['custom_form'], vars: {}, bag } },
    };
  }
  return {
    globals: {
      ...ENGINE_FLAGS,
      '#title_text': form.title ?? '', '#form_text': form.body ?? '',
      '#form_button_length': buttons.length, '#form_button_contents': buttons.map(() => 'button'),
    },
    collections: {
      form_buttons: buttons.map((b) => ({
        role: b.role ?? 'button',
        '#form_button_text': b.text ?? '', '#form_button_texture': b.texture ?? '',
        '#form_button_texture_file_system': b.texture ? 'InUserPackage' : '',
      })),
    },
    factories: { server_form_factory: { roles: ['long_form'], vars: {}, bag: { '#title_text': form.title ?? '', '#form_text': form.body ?? '' } } },
  };
}

// hud: { title, subtitle, actionbar, sidebar, chat: [line], titleCleared }
// /title clear removes the factory's control and leaves the title string bound.
export function hudHost(h) {
  const factories = { subtitle_container_factory: { roles: ['subtitle_container'], vars: { $subtitle_anchor: 'top_right', $subtitle_offset: [0, 50], $subtitle_panel_anchor: 'top_right' } } };
  if (h.title && !h.titleCleared) factories.hud_title_text_factory = { roles: ['hud_title_text'], vars: { $title_text: h.title, $subtitle_text: h.subtitle ?? '' } };
  if (h.actionbar) factories.hud_actionbar_text_factory = { roles: ['hud_actionbar_text'], vars: { $actionbar_text: { __string: true, __rawtext: true, value: h.actionbar } } };
  if (h.chat?.length) factories.chat_item_factory = { name: 'chat_grid_item', roles: h.chat.map(() => 'chat_item'), vars: {} };
  return {
    globals: {
      '#hud_title_text_string': h.title ?? '', '#hud_subtitle_text_string': h.subtitle ?? '',
      '#hud_visible': true, '#hud_visible_centered': true, '#hotbar_visible': true, '#chat_visible': true, '#is_spectator_mode': false, '#gamepad_helper_visible': false,
      '#player_position_text': h.coords ?? '', '#objective_sidebar_name': h.sidebar ?? '',
    },
    collections: {},
    factories,
  };
}

// chest: { title, slots: [{ id_aux, count, name, durability }] }
export function chestHost(c) {
  return {
    globals: { '#container_title': c.title ?? '', ...ENGINE_FLAGS },
    hostVars: { $container_title: c.title ?? 'Chest' },
    collections: {
      container_items: (c.slots || []).map((s) => ({
        // containers draw items from the engine's #item_renderer_data (1.26.50); the mock keeps the aux value there
        '#item_id_aux': s.id_aux ?? -1, '#item_renderer_data': s.id_aux ?? -1, '#inventory_stack_count': s.count > 1 ? String(s.count) : '', '#hover_text': s.name ?? '',
        // both durability bindings give the maximum durability as a float (HOST-17, entity-inventory-ui 2.4)
        ...(s.durability != null && { '#item_durability_total_amount': num(s.durability), '#item_durability_current_amount': num(s.durability) }),
      })),
    },
    factories: {},
  };
}

export function mergeHost(base, extra) {
  if (!extra) return base;
  return {
    globals: { ...base.globals, ...(extra.globals || {}) },
    collections: { ...base.collections, ...(extra.collections || {}) },
    factories: { ...base.factories, ...(extra.factories || {}) },
    hostVars: { ...(base.hostVars || {}), ...(extra.hostVars || {}) },
  };
}
