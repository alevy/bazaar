from django.db import models


class Rsvp(models.Model):
    """One sign-up for the retreat (table events_rsvp)."""
    name = models.CharField(max_length=100)
    email = models.EmailField()
    attending = models.BooleanField(default=True)
    guests = models.PositiveSmallIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name
