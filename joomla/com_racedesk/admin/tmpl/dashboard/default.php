<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

\defined('_JEXEC') or die;

// The page in Joomla's administrator. What it shows is worked out in src/View/Dashboard/HtmlView.php.

use Joomla\CMS\Language\Text;

/** @var \Isora\Component\Racedesk\Administrator\View\Dashboard\HtmlView $this */
?>
<div class="card"><div class="card-body">
	<p><?php echo Text::_('COM_RACEDESK_DASHBOARD_INTRO'); ?></p>
	<p><a class="btn btn-primary" href="<?php echo $this->escape($this->address); ?>" target="_blank" rel="noopener"><?php echo Text::_('COM_RACEDESK_DASHBOARD_OPEN'); ?></a></p>
	<p><?php echo Text::_('COM_RACEDESK_DASHBOARD_OFFICE'); ?></p>
</div></div>
<table class="table mt-3">
	<thead><tr><th scope="col" class="w-10"><?php echo Text::_('JSTATUS'); ?></th><th scope="col"><?php echo Text::_('COM_RACEDESK_DASHBOARD_STEPS'); ?></th></tr></thead>
	<tbody>
	<?php foreach ($this->steps as [$done, $title, $text]) : ?>
		<tr>
			<td><span class="badge <?php echo $done ? 'bg-success' : 'bg-warning text-dark'; ?>"><?php echo Text::_($done ? 'COM_RACEDESK_READY' : 'COM_RACEDESK_NOT_YET'); ?></span></td>
			<th scope="row"><?php echo $title; ?><div class="fw-normal"><?php echo $text; ?></div></th>
		</tr>
	<?php endforeach; ?>
	</tbody>
</table>
