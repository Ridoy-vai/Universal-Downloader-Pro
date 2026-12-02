import { Router } from 'express';
import { z } from 'zod';

const router = Router();

const contactSchema = z.object({
  name: z.string().trim().min(2, 'Name is required').max(100),
  email: z.string().trim().email('Valid email is required'),
  subject: z.string().trim().min(3, 'Subject is required').max(140),
  message: z.string().trim().min(10, 'Message must be at least 10 characters').max(2000),
});

router.post('/', (req, res) => {
  const parsed = contactSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid contact message' });
    return;
  }
  res.status(201).json({
    ok: true,
    message: 'Your message has been received by our support team. We respond within 1 business day.',
  });
});

export default router;
