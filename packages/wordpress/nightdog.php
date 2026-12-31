<?php
/**
 * Plugin Name:       Nightdog
 * Description:       Lets Nightdog on your own computer see who has access to this site: accounts, plugins and open sign-ins. It only reads.
 * Version:           1.0.0
 * Requires at least: 5.8
 * Requires PHP:      7.4
 * License:           AGPL-3.0-only
 * Update URI:        false
 */

// This plugin answers one question, for whoever has the key that was made with it: who and what has access to this site?
// It takes nothing in but that key, changes and stores nothing, and calls no other server. Removing it leaves nothing behind.
// `Update URI: false` above: nobody can publish an "update" for it under the same name on wordpress.org.

defined( 'ABSPATH' ) || exit;

const NIGHTDOG_VERSION = '1.0.0';
// SHA-256 of the key and the address of this site. The key itself is only on the computer that made this file.
const NIGHTDOG_KEY_HASH = '{{KEY_HASH}}';
// More accounts than this with extra rights is not a list that a person can look through.
const NIGHTDOG_MOST = 1000;

add_action(
	'rest_api_init',
	function () {
		register_rest_route(
			'nightdog/v1',
			'/access',
			array(
				'methods'             => 'GET',
				'callback'            => 'nightdog_access',
				'permission_callback' => 'nightdog_may_read',
				'show_in_index'       => false,
			)
		);
	}
);

// No key, a wrong key, plain http and a copy of the site at another address all get the same refusal from WordPress.
function nightdog_may_read( WP_REST_Request $request ) {
	$https = is_ssl() || 0 === stripos( (string) $request->get_header( 'x-forwarded-proto' ), 'https' );
	$host  = strtolower( (string) wp_parse_url( home_url(), PHP_URL_HOST ) );
	$key   = (string) $request->get_header( 'x-nightdog-key' );
	return $https && hash_equals( NIGHTDOG_KEY_HASH, hash( 'sha256', $key . ':' . $host ) );
}

function nightdog_answer( array $data ) {
	$response = new WP_REST_Response( array( 'version' => NIGHTDOG_VERSION ) + $data );
	$response->header( 'Cache-Control', 'private, no-store' );
	$response->header( 'X-LiteSpeed-Cache-Control', 'no-cache' );
	return $response;
}

// What an account can do, read the way WordPress does it: a role counts by its name alone, also when its value is false.
function nightdog_rights( array $caps, array $roles ) {
	$rights = array();
	foreach ( $caps as $name => $on ) {
		if ( isset( $roles[ $name ] ) ) {
			$rights = array_merge( $rights, $roles[ $name ] );
		} elseif ( $on ) {
			$rights[] = (string) $name;
		}
	}
	$rights = array_values( array_unique( $rights ) );
	sort( $rights, SORT_STRING );
	return $rights;
}

// A list that WordPress keeps as text in the database. Never makes objects of it.
function nightdog_list( $text ) {
	$list = @unserialize( trim( (string) $text ), // WordPress trims too, so a space in front hides nothing
		 array( 'allowed_classes' => false ) );
	return is_array( $list ) ? $list : array();
}

function nightdog_access( WP_REST_Request $request ) {
	global $wpdb;
	defined( 'DONOTCACHEPAGE' ) || define( 'DONOTCACHEPAGE', true );
	if ( is_multisite() ) {
		return nightdog_answer( array( 'problem' => 'multisite' ) );
	}

	// Accounts that can only read, such as subscribers and customers, are left out: they are visitors.
	$roles    = array();
	$visitors = array( '', serialize( array() ) );
	foreach ( wp_roles()->roles as $name => $role ) {
		$roles[ $name ] = array_map( 'strval', array_keys( array_filter( (array) $role['capabilities'] ) ) );
		if ( ! array_diff( $roles[ $name ], array( 'read', 'level_0' ) ) ) {
			$visitors[] = serialize( array( $name => true ) );
		}
	}

	// Straight from the tables: a plugin can hide an account from the lists of WordPress, but not from here.
	// As bytes, so that a role whose name only looks like that of a visitor is not left out.
	$rows = $wpdb->get_results(
		$wpdb->prepare(
			"SELECT u.ID, u.user_email, u.user_registered, m.meta_value FROM {$wpdb->users} u JOIN {$wpdb->usermeta} m ON m.user_id = u.ID
			WHERE m.meta_key = %s AND CAST(m.meta_value AS BINARY) NOT IN (" . implode( ',', array_fill( 0, count( $visitors ), '%s' ) ) . ') ORDER BY u.ID LIMIT %d',
			array_merge( array( $wpdb->get_blog_prefix() . 'capabilities' ), $visitors, array( 20 * NIGHTDOG_MOST ) )
		)
	);
	if ( ! $rows ) {
		return nightdog_answer( array( 'problem' => 'no-accounts' ) );
	}
	if ( count( $rows ) >= 20 * NIGHTDOG_MOST ) {
		return nightdog_answer( array( 'problem' => 'too-many' ) );
	}

	$key      = (string) $request->get_header( 'x-nightdog-key' );
	$accounts = array();
	$sets     = array(); // most accounts share their rights, so each set goes along once
	foreach ( $rows as $row ) {
		$caps   = nightdog_list( $row->meta_value );
		$rights = nightdog_rights( $caps, $roles );
		if ( ! array_diff( $rights, array( 'read', 'level_0' ) ) ) {
			continue;
		}
		$set          = hash( 'sha256', serialize( $rights ) );
		$sets[ $set ] = $rights;

		$id    = (int) $row->ID;
		$email = strtolower( trim( $row->user_email ) );
		$can   = array();
		foreach ( $caps as $name => $on ) {
			if ( $on || isset( $roles[ $name ] ) ) {
				$can[] = (string) $name;
			}
		}
		if ( isset( $accounts[ $id ] ) ) {
			$accounts[ $id ]['can']    = array_values( array_unique( array_merge( $accounts[ $id ]['can'], $can ) ) );
			$accounts[ $id ]['sets'][] = $set;
			continue;
		}
		$accounts[ $id ] = array(
			'id'         => $id,
			'can'        => $can, // names of roles, and rights that were given to this account alone
			'sets'       => array( $set ),
			'domain'     => (string) substr( (string) strrchr( $email, '@' ), 1 ),
			'address'    => hash_hmac( 'sha256', $email, $key ), // the address itself never leaves the site
			'registered' => (string) $row->user_registered,
			'keys'       => array(),
			'signIns'    => array(),
		);
	}

	if ( ! $accounts ) {
		return nightdog_answer( array( 'problem' => 'no-accounts' ) );
	}
	if ( count( $accounts ) > NIGHTDOG_MOST ) {
		return nightdog_answer( array( 'problem' => 'too-many' ) );
	}

	$ids   = array_keys( $accounts );
	$shown = array_map( 'intval', get_users( array( 'include' => $ids, 'fields' => 'ID', 'number' => -1 ) ) );
	foreach ( $ids as $id ) {
		$accounts[ $id ]['hidden'] = ! in_array( $id, $shown, true );
	}

	$rows = $wpdb->get_results( "SELECT user_id, meta_key, meta_value FROM {$wpdb->usermeta} WHERE meta_key IN ('_application_passwords', 'session_tokens') AND user_id IN (" . implode( ',', $ids ) . ')' ); // $ids are whole numbers
	foreach ( (array) $rows as $row ) {
		foreach ( nightdog_list( $row->meta_value ) as $item ) {
			if ( ! is_array( $item ) ) {
				continue;
			}
			if ( '_application_passwords' === $row->meta_key ) {
				$accounts[ (int) $row->user_id ]['keys'][] = (string) ( $item['uuid'] ?? 'unknown' ); // its number, never the password or its hash
			} elseif ( ( $item['expiration'] ?? 0 ) > time() ) {
				$accounts[ (int) $row->user_id ]['signIns'][] = array(
					'at'      => (int) ( $item['login'] ?? 0 ),
					'network' => wp_privacy_anonymize_ip( (string) ( $item['ip'] ?? '' ) ), // without its last part
				);
			}
		}
	}

	require_once ABSPATH . 'wp-admin/includes/plugin.php';
	$active  = array_map( 'strval', array_filter( nightdog_list( $wpdb->get_var( "SELECT option_value FROM {$wpdb->options} WHERE option_name = 'active_plugins'" ) ), 'is_scalar' ) );
	$plugins = array();
	$add     = function ( $file, $data, $on ) use ( &$plugins ) {
		$plugins[ $file ] = array(
			'file'    => $file,
			'name'    => (string) ( $data['Name'] ?? '' ),
			'version' => (string) ( $data['Version'] ?? '' ),
			'active'  => $on,
		);
	};
	foreach ( get_plugins() as $file => $data ) {
		$add( $file, $data, in_array( $file, $active, true ) );
	}
	foreach ( $active as $file ) {
		// Runs, but has no name, so WordPress does not list it.
		if ( ! isset( $plugins[ $file ] ) && is_file( WP_PLUGIN_DIR . '/' . $file ) ) {
			$add( $file, array(), true );
		}
	}
	foreach ( get_mu_plugins() as $file => $data ) {
		$add( 'mu-plugins/' . $file, $data, true );
	}
	foreach ( get_dropins() as $file => $data ) {
		$add( 'wp-content/' . $file, $data, true );
	}

	return nightdog_answer(
		array(
			'time'     => time(),
			'rights'   => $sets,
			'accounts' => array_values( $accounts ),
			'plugins'  => array_values( $plugins ),
		)
	);
}
